import { Hono, type Context, type MiddlewareHandler } from "hono";
import type { BudgetDecision, WorkspaceBudgetKind } from "./workspace-budget.js";
import { HTTPException } from "hono/http-exception";
import { bearerAuth } from "hono/bearer-auth";
import { bodyLimit } from "hono/body-limit";
import type { DataStore, EndpointStore, FindingAlertStore, FindingEmailLevel, UptimeStore } from "./data-model.js";
import { isLower } from './finding-alerts.js'
import { LIVE_VERSION, type LiveSignals } from './live.js'
import type { AiDesk, AiReply, AiStore } from './ai/desk.js'
import type { CheckResult } from './uptime/checker.js'
import { monitorUrl } from './uptime/address.js'
import { CHECK_REASONS } from './uptime/reasons.js'
import { randomUUID } from 'node:crypto'
import { collectorTokenHash, newCollectorToken } from './collector-contract.js'
import { enrolmentCodeHash, newEnrolmentCode } from './endpoint/contract.js'
import {
  StoreInputError,
  StoreNotFoundError,
  StoreQuotaError,
  CaseConflictError,
} from "./storage/postgres-store.js";
import { listRuleCatalog } from "./detections.js";
import { reportTrouble } from "./uptime/schedule.js";
import { combineAttackOrigins, type CountryCount } from "./attack-origins.js";
import { evaluateIngestBatch } from "./web-detections.js";
import {
  isEmail,
  isRecord,
  isUuid,
  MAX_BODY_BYTES,
  parseCaseCreate,
  parseCasePatch,
  parseFindingPatch,
  parseEndpointProcessQuery,
  parseEventBatch,
  parseEventQuery,
  ValidationError,
} from "./private-validation.js";

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43,128}$/;
const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

type ErrorStatus = 400 | 401 | 403 | 404 | 405 | 409 | 413 | 429 | 500 | 503;
function errorResponse(
  c: Context,
  status: ErrorStatus,
  code: string,
  message: string,
) {
  return c.json({ error: { code, message } }, status);
}

function jsonContentType(request: Request): boolean {
  const value = request.headers.get("content-type");
  return (
    value !== null &&
    /^application\/json(?:\s*;\s*charset\s*=\s*"?utf-8"?)?\s*$/i.test(value)
  );
}

const sameOriginMutation: MiddlewareHandler = async (c, next) => {
  const origin = c.req.header("origin");
  if (origin === undefined) return next();
  try {
    if (new URL(origin).origin === new URL(c.req.url).origin) return next();
  } catch {
    // Invalid Origin values fail closed.
  }
  return errorResponse(
    c,
    403,
    "ORIGIN_FORBIDDEN",
    "Request origin is not allowed",
  );
};

async function parseJson(c: Context): Promise<unknown> {
  if (!jsonContentType(c.req.raw)) throw new ValidationError();
  try {
    return await c.req.json();
  } catch {
    throw new ValidationError();
  }
}

/** Set by the gateway once it has checked the membership, never read from the request. */
type WorkspaceEnv = { Variables: { workspaceId?: string; userId?: string } };

/**
 * Single configured-operator service key for a trusted, single workspace.
 * This is not interactive identity or multi-tenant authorization.
 */
export function createPrivateApi({
  store,
  token,
  prefix = "/api/private/v1",
  authenticate,
  consumeBudget,
  issueInvitation,
  manageCollector,
  collectorEnabled = false,
  endpoints,
  uptime,
  ai,
  findingAlerts,
  live,
  team,
  signInOrigins,
  geoConfigured = () => false,
}: {
  store: DataStore;
  token: string;
  prefix?: "/api/private/v1" | "/api/workspace/v1";
  authenticate?: MiddlewareHandler;
  issueInvitation?: (request:Request,input:{email:string;role:'admin'|'analyst'|'viewer'})=>Promise<{workspaceName:string;workspaceId:string;expiresAt:string;signupUrl:string}|'limit'|null>;
  manageCollector?: (request: Request) => Promise<boolean>
  collectorEnabled?: boolean
  endpoints?: { store: EndpointStore; enabled: boolean }
  /** Without a checker the page explains how to switch monitoring on. */
  team?: {
    list: (request: Request) => Promise<{ members: { id: string; name: string; email: string; role: string; you: boolean }[]; invitations: { email: string; role: string; expiresAt: string }[] } | null>
    /** Null means the caller is not an administrator with a fresh authenticator check. */
    cancelInvitation: (request: Request, email: string) => Promise<boolean | null>
    changeMember: (request: Request, memberId: string, role: 'admin' | 'analyst' | 'viewer' | 'removed') => Promise<boolean | null>
  }
  /** Without a desk, AI is not connected on this installation and nothing can be sent anywhere. */
  ai?: { store: Pick<AiStore, 'aiOverview' | 'setAiEnabled'>; desk: AiDesk | null }
  uptime?: { store: UptimeStore; check: ((url: string, trial: boolean, workspaceId?: string) => Promise<CheckResult | null>) | null; emailAlerts: boolean }
  findingAlerts?: { store: FindingAlertStore; emailAlerts: boolean; tellReduced?: (workspaceId: string, change: FindingEmailLevel | 'weekly-off') => void }
  live?: LiveSignals
  /** Refused sign-in attempts by country for the request's verified workspace (or installation, for the owner). */
  signInOrigins?: (request: Request) => Promise<{ scope: 'workspace'; countries: { country: string; failures: number }[] }>
  geoConfigured?: () => boolean
  consumeBudget?: (kind: WorkspaceBudgetKind, context: Context) => Promise<BudgetDecision>;
}): Hono<WorkspaceEnv> {
  const PREFIX = prefix;
  const ENDPOINT_PROCESSES = new RegExp(`^${PREFIX}/endpoints/[^/]+/processes$`);
  const TEAM_ROUTES = new Set([`${PREFIX}/team`, `${PREFIX}/team/invitations/cancel`, `${PREFIX}/team/members`]);
  const AI_WRITES = new RegExp(`^${PREFIX}/ai/(?:switch|briefing|(?:findings|cases)/[^/]+)$`);
  const UPTIME_WRITES = new RegExp(`^${PREFIX}/uptime/(?:monitors|alerts/read)$`);
  const UPTIME_MONITOR = new RegExp(`^${PREFIX}/uptime/monitors/[^/]+$`);
  const ENDPOINT_WRITES = new RegExp(`^${PREFIX}/endpoints/(?:enrolments|[^/]+/(?:approve|revoke))$`);
  if (!TOKEN_PATTERN.test(token))
    throw new Error("Private API requires a strong base64url service token");

  const app = new Hono<WorkspaceEnv>();
  const buckets = new Map<
    "read" | "ingest" | "case-write",
    { windowStart: number; count: number }
  >();
  const authentication = authenticate ?? bearerAuth({
    token,
    realm: "veycord-private-api",
    noAuthenticationHeader: { message: "Authentication required" },
    invalidToken: { message: "Authentication required" },
    invalidAuthenticationHeader: { message: "Authentication required" },
  });

  app.use("*", async (c, next) => {
    await next();
    for (const [name, value] of Object.entries(NO_STORE_HEADERS))
      c.header(name, value);
  });
  app.use(PREFIX, authentication);
  app.use(`${PREFIX}/*`, authentication);
  app.use("*", async (c, next) => {
    const params = new URL(c.req.url).searchParams;
    const path = new URL(c.req.url).pathname;
    const eventSearch = c.req.method === "GET" && (path === `${PREFIX}/events` || path === `${PREFIX}/event-counts`);
    if (
      params.has("token") ||
      params.has("access_token") ||
      params.has("authorization") ||
      (params.size > 0 && !eventSearch && !(live && c.req.method === "GET" && path === `${PREFIX}/live`) && !(c.req.method === "GET" && ENDPOINT_PROCESSES.test(path)))
    ) {
      return errorResponse(
        c,
        400,
        "INVALID_ARGUMENT",
        "Request could not be validated",
      );
    }
    await next();
  });

  const rateLimit =
    (kind: WorkspaceBudgetKind): MiddlewareHandler =>
    async (c, next) => {
      if (consumeBudget) {
        let decision: BudgetDecision;
        try { decision = await consumeBudget(kind, c); }
        catch { return errorResponse(c, 503, "BUDGET_UNAVAILABLE", "Request limits are temporarily unavailable. Try again later."); }
        if (!decision.allowed) {
          c.header("Retry-After", String(decision.retryAfterSeconds));
          return errorResponse(c, 429, "RATE_LIMITED", "Request rate limit exceeded. Wait before trying again.");
        }
        await next();
        return;
      }
      const now = Date.now();
      const limit = kind === "read" ? 60 : 10;
      let bucket = buckets.get(kind);
      if (!bucket || now - bucket.windowStart >= 60_000) {
        bucket = { windowStart: now, count: 0 };
        buckets.set(kind, bucket);
      }
      if (bucket.count >= limit) {
        c.header(
          "Retry-After",
          String(
            Math.max(1, Math.ceil((bucket.windowStart + 60_000 - now) / 1000)),
          ),
        );
        return errorResponse(
          c,
          429,
          "RATE_LIMITED",
          "Request rate limit exceeded",
        );
      }
      bucket.count += 1;
      await next();
    };
  const bodyLimitMiddleware = bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: (c) =>
      errorResponse(
        c,
        413,
        "PAYLOAD_TOO_LARGE",
        "Request body exceeds the allowed size",
      ),
  });
  const validateContentLength: MiddlewareHandler = async (c, next) => {
    const declared = c.req.header("content-length");
    if (declared !== undefined && !/^\d+$/.test(declared)) {
      return errorResponse(
        c,
        400,
        "INVALID_ARGUMENT",
        "Request could not be validated",
      );
    }
    if (declared !== undefined && Number(declared) > MAX_BODY_BYTES) {
      return errorResponse(
        c,
        413,
        "PAYLOAD_TOO_LARGE",
        "Request body exceeds the allowed size",
      );
    }
    await next();
  };
  const withStore = async <T>(
    c: Context,
    operation: () => Promise<T>,
  ): Promise<T | Response> => {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof StoreInputError) return errorResponse(c, 400, "INVALID_ARGUMENT", "Request could not be validated");
      if (error instanceof StoreNotFoundError) return errorResponse(c, 404, "NOT_FOUND", "Record not found");
      if (error instanceof StoreQuotaError) return errorResponse(c, 409, "QUOTA_EXCEEDED", "A configured workspace storage limit has been reached");
      if (error instanceof CaseConflictError) return errorResponse(c, 409, "CASE_CONFLICT", "This case changed since you loaded it. Refresh the case before saving again.");
      reportTrouble("workspace.storage_failed");
      return errorResponse(
        c,
        503,
        "SERVICE_UNAVAILABLE",
        "The service is temporarily unavailable",
      );
    }
  };

  app.get(`${PREFIX}/health`, rateLimit("read"), async (c) => {
    const result = await withStore(c, () => store.ping());
    if (result instanceof Response) return result;
    return c.json({ data: { status: "ok" } });
  });

  app.get(`${PREFIX}/rules`, rateLimit("read"), (c) =>
    c.json({ data: listRuleCatalog() }),
  );

  app.get(`${PREFIX}/summary`, rateLimit("read"), async (c) => {
    const result = await withStore(c, () => store.summary());
    return result instanceof Response ? result : c.json({ data: result });
  });

  app.get(`${PREFIX}/analytics`, rateLimit("read"), async (c) => {
    if (new URL(c.req.url).search) throw new ValidationError();
    const result = await withStore(c, () => store.analytics());
    return result instanceof Response ? result : c.json({ data: result });
  });

  app.get(`${PREFIX}/attack-origins`, rateLimit("read"), async (c) => {
    const sourceEvents = await withStore(c, () => store.attackOrigins());
    if (sourceEvents instanceof Response) return sourceEvents;
    let signIn: { scope: 'workspace'; countries: CountryCount[] } | null = null;
    if (signInOrigins) {
      try {
        const result = await signInOrigins(c.req.raw);
        signIn = { scope: result.scope, countries: result.countries.map(row => ({ country: row.country, count: row.failures })) };
      } catch {
        signIn = null;
      }
    }
    return c.json({ data: combineAttackOrigins({ sourceEvents, signInFailures: signIn?.countries ?? null, signInScope: signIn?.scope ?? "unavailable", lookupConfigured: geoConfigured() }) });
  });

  app.get(`${PREFIX}/operations`, rateLimit("read"), async (c) => {
    if (new URL(c.req.url).search) throw new ValidationError();
    const result = await withStore(c, () => store.operations());
    return result instanceof Response ? result : c.json({ data: result });
  });

  app.get(`${PREFIX}/audit`, rateLimit("read"), async (c) => {
    if (new URL(c.req.url).search) throw new ValidationError();
    const result = await withStore(c, () => store.listAudit(100));
    return result instanceof Response ? result : c.json({ data: result });
  });

  app.get(`${PREFIX}/events`, rateLimit("read"), async (c) => {
    const query = parseEventQuery(new URL(c.req.url).searchParams);
    // Read first, so an event stored in between is announced as new instead of being missed.
    const seen = live?.now(c.get('workspaceId') ?? '');
    const result = await withStore(c, () => store.listEvents(query));
    return result instanceof Response
      ? result
      : c.json({ data: result.data, page: { nextCursor: result.nextCursor, ...(seen && { live: seen }) } });
  });

  app.get(`${PREFIX}/event-counts`, rateLimit("read"), async (c) => {
    const params = new URL(c.req.url).searchParams;
    if (params.has("limit") || params.has("cursor")) throw new ValidationError();
    const query = parseEventQuery(params);
    const result = await withStore(c, () => store.countEvents(query));
    return result instanceof Response ? result : c.json({ data: result });
  });

  app.post(
    `${PREFIX}/events`,
    sameOriginMutation,
    rateLimit("ingest"),
    validateContentLength,
    bodyLimitMiddleware,
    async (c) => {
      const body = await parseJson(c);
      const events = parseEventBatch(body);
      const result = await withStore(c, async () => {
        const evaluated = evaluateIngestBatch(events);
        return store.ingest(evaluated.map(item => item.event), evaluated.map(item => item.matches));
      });
      return result instanceof Response
        ? result
        : c.json({ data: result }, 202);
    },
  );

  app.get(`${PREFIX}/findings`, rateLimit("read"), async (c) => {
    if (new URL(c.req.url).search) throw new ValidationError();
    const result = await withStore(c, () => store.listFindings(100));
    return result instanceof Response ? result : c.json({ data: result });
  });

  app.get(`${PREFIX}/findings/:id/story`, rateLimit("read"), async (c) => {
    const id = c.req.param("id");
    if (new URL(c.req.url).search || !isUuid(id)) throw new ValidationError();
    const result = await withStore(c, () => store.findingStory(id));
    if (result instanceof Response) return result;
    return result ? c.json({ data: result }) : errorResponse(c, 404, "NOT_FOUND", "Finding was not found");
  });

  app.get(`${PREFIX}/source-health`, rateLimit("read"), async (c) => {
    if (new URL(c.req.url).search) throw new ValidationError();
    const result = await withStore(c, () => store.listSourceHealth());
    return result instanceof Response ? result : c.json({ data: { enabled: collectorEnabled, windowHours: 24, sources: result } });
  });

  app.get(`${PREFIX}/cases`, rateLimit("read"), async (c) => {
    if (new URL(c.req.url).search) throw new ValidationError();
    const result = await withStore(c, () => store.listCases(100));
    return result instanceof Response ? result : c.json({ data: result });
  });

  app.get(`${PREFIX}/members`, rateLimit("read"), async (c) => {
    if (new URL(c.req.url).search) throw new ValidationError();
    const result = await withStore(c, () => store.listMembers());
    return result instanceof Response ? result : c.json({ data: result });
  });

  if (manageCollector) {
    // Administrators only: the identity layer allows other roles just the routes it lists.
    app.post(`${PREFIX}/practice-attack`, sameOriginMutation, rateLimit('case-write'), async c => {
      if (new URL(c.req.url).search) throw new ValidationError()
      const result = await withStore(c, () => store.practiceAttack())
      return result instanceof Response ? result : c.json({ data: result })
    })
    app.get(`${PREFIX}/detection-settings`, rateLimit('read'), async c => {
      if (new URL(c.req.url).search) throw new ValidationError()
      const result = await withStore(c, () => store.failedSignInThreshold())
      return result instanceof Response ? result : c.json({ data: { failedSignInThreshold: result } })
    })
    app.patch(`${PREFIX}/detection-settings`, sameOriginMutation, rateLimit('case-write'), validateContentLength, bodyLimitMiddleware, async c => {
      if (new URL(c.req.url).search) throw new ValidationError()
      const body = await parseJson(c)
      if (!isRecord(body) || Object.keys(body).join() !== 'failedSignInThreshold') throw new ValidationError()
      const threshold = Number(body.failedSignInThreshold)
      if (typeof body.failedSignInThreshold !== 'number' || !Number.isInteger(threshold) || threshold < 5 || threshold > 25) throw new ValidationError()
      const result = await withStore(c, () => store.setFailedSignInThreshold(threshold))
      if (result instanceof Response) return result
      return result ? c.json({ data: { failedSignInThreshold: threshold } }) : errorResponse(c, 409, 'NOT_CHANGED', 'The limit was not changed. Check your administrator access and audit storage.')
    })
    app.get(`${PREFIX}/sources`, rateLimit('read'), async c => {
      if (new URL(c.req.url).search) throw new ValidationError()
      const result = await withStore(c, () => store.listCollectorSources())
      return result instanceof Response ? result : c.json({ data: { enabled: collectorEnabled, sources: result } })
    })
    app.post(`${PREFIX}/sources`, sameOriginMutation, rateLimit('case-write'), validateContentLength, bodyLimitMiddleware, async c => {
      if (new URL(c.req.url).search) throw new ValidationError()
      if (!collectorEnabled) return errorResponse(c, 503, 'COLLECTOR_DISABLED', 'Source connections are not enabled on this installation yet')
      const value = await parseJson(c)
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError()
      const body = value as Record<string, unknown>
      if (Object.keys(body).some(key => !['source','ttlHours'].includes(key)) || typeof body.source !== 'string' || !/^[a-z][a-z0-9._-]{0,79}$/.test(body.source) || !Number.isInteger(body.ttlHours) || Number(body.ttlHours) < 1 || Number(body.ttlHours) > 2160) throw new ValidationError()
      const mfa = await manageCollector(c.req.raw)
      if (!mfa) return errorResponse(c, 403, 'FRESH_MFA_REQUIRED', 'An administrator must confirm a current authenticator code before creating a source key')
      const token = newCollectorToken()
      const result = await withStore(c, () => store.issueCollectorSource({ source: body.source as string, ttlHours: Number(body.ttlHours), tokenHash: collectorTokenHash(token), id: randomUUID() }))
      if (result instanceof Response) return result
      if (!result) return errorResponse(c, 409, 'SOURCE_LIMIT', 'Could not create a source key. Check workspace limits and administrator access.')
      return c.json({ data: { ...result, token } }, 201)
    })
    app.delete(`${PREFIX}/sources/:id`, sameOriginMutation, rateLimit('case-write'), async c => {
      if (new URL(c.req.url).search) throw new ValidationError()
      const id = c.req.param('id')
      if (!isUuid(id)) throw new ValidationError()
      if (!(await manageCollector(c.req.raw))) return errorResponse(c, 403, 'FRESH_MFA_REQUIRED', 'An administrator must confirm a current authenticator code before revoking a source key')
      const result = await withStore(c, () => store.revokeCollectorSource(id))
      if (result instanceof Response) return result
      return result ? c.json({ data: { revoked: true } }) : errorResponse(c, 404, 'NOT_FOUND', 'Source key not found')
    })
  }

  if (manageCollector && endpoints) {
    const freshAdmin = (action: string): MiddlewareHandler => async (c, next) => {
      if (!(await manageCollector(c.req.raw))) return errorResponse(c, 403, 'FRESH_MFA_REQUIRED', `An administrator must confirm a current authenticator code before ${action}`)
      await next()
    }
    app.get(`${PREFIX}/endpoints`, rateLimit('read'), async c => {
      const result = await withStore(c, () => endpoints.store.listEndpoints())
      return result instanceof Response ? result : c.json({ data: { enabled: endpoints.enabled, endpoints: result } })
    })
    app.get(`${PREFIX}/endpoints/:id/processes`, rateLimit('read'), async c => {
      const id = c.req.param('id')
      if (!isUuid(id)) throw new ValidationError()
      const query = parseEndpointProcessQuery(new URL(c.req.url).searchParams)
      const result = await withStore(c, () => endpoints.store.listEndpointProcesses(id, query))
      return result instanceof Response ? result : c.json({ data: result.data, page: { nextCursor: result.nextCursor, from: query.from, to: query.to } })
    })
    app.post(`${PREFIX}/endpoints/enrolments`, sameOriginMutation, rateLimit('case-write'), freshAdmin('adding a device'), async c => {
      if (!endpoints.enabled) return errorResponse(c, 503, 'ENDPOINTS_DISABLED', 'Device collection is not enabled on this installation yet')
      const code = newEnrolmentCode()
      const result = await withStore(c, () => endpoints.store.issueEndpointEnrolment({ id: randomUUID(), codeHash: enrolmentCodeHash(code)! }))
      if (result instanceof Response) return result
      return result ? c.json({ data: { code, expiresAt: result.expiresAt } }, 201) : errorResponse(c, 409, 'ENDPOINT_LIMIT', 'Could not create an enrolment code. Check workspace limits and administrator access.')
    })
    // Revoking stays available while collection is switched off: containment must not depend on a feature flag.
    app.post(`${PREFIX}/endpoints/:id/:action{approve|revoke}`, sameOriginMutation, rateLimit('case-write'), freshAdmin('changing a device'), async c => {
      const id = c.req.param('id')
      if (!isUuid(id)) throw new ValidationError()
      const approve = c.req.param('action') === 'approve'
      const result = await withStore(c, () => approve ? endpoints.store.approveEndpoint(id) : endpoints.store.revokeEndpoint(id))
      if (result instanceof Response) return result
      return result ? c.json({ data: { status: approve ? 'active' : 'revoked' } }) : errorResponse(c, 404, 'NOT_FOUND', approve ? 'No device is waiting for approval with that ID' : 'Device not found')
    })
  }

  if (ai) {
    const answered = (c: Context, reply: AiReply) => {
      switch (reply.kind) {
        case 'answer': return c.json({ data: { answer: reply.answer, evidence: reply.evidence, at: reply.at } })
        case 'quiet': return c.json({ data: { quiet: true } })
        case 'missing': return errorResponse(c, 404, 'NOT_FOUND', 'This item was not found')
        case 'blocked': return errorResponse(c, 409, 'AI_BLOCKED', { evidence: 'The AI Firewall stopped this answer because the evidence did not back it.', unsafe: 'The AI Firewall stopped this answer because it held something unsafe.', shape: 'The AI Firewall stopped this answer because it was not in the expected form.' }[reply.reason])
        case 'off': case 'stopped': return errorResponse(c, 409, 'AI_OFF', 'Veycord AI is off for this workspace')
        case 'busy': return errorResponse(c, 429, 'AI_BUSY', 'Another answer is being written. Try again in a moment.')
        case 'person_limit': return errorResponse(c, 429, 'AI_LIMIT', 'You have used your AI answers for today. They start again at 02:00 South African time.')
        case 'workspace_limit': return errorResponse(c, 429, 'AI_LIMIT', 'This workspace has used its AI answers for today. They start again at 02:00 South African time.')
        case 'service_limit': return errorResponse(c, 429, 'AI_LIMIT', 'Veycord AI has reached its limit for today. It starts again at 02:00 South African time.')
        case 'denied': return errorResponse(c, 403, 'ACCESS_DENIED', 'Workspace membership is required')
        default: return errorResponse(c, 503, 'AI_UNAVAILABLE', 'Veycord AI could not answer right now. Your monitoring is not affected.')
      }
    }
    /** Fixed choices only: no field anywhere takes a question or instructions from a person. */
    const choices = async (c: Context, asks: readonly string[]) => {
      if (new URL(c.req.url).search) throw new ValidationError()
      const body = await parseJson(c)
      if (!isRecord(body) || Object.keys(body).sort().join() !== (asks.length ? 'ask,style' : 'style') || (body.style !== 'plain' && body.style !== 'technical') || (asks.length && !asks.includes(body.ask as string))) throw new ValidationError()
      return { style: body.style as 'plain' | 'technical', ask: body.ask as 'explain' | 'spread' | 'gaps' | 'report' }
    }
    const itemId = (c: Context) => { const id = c.req.param('id'); if (!id || !isUuid(id)) throw new ValidationError(); return id }
    const run = async (c: Context, ask: (desk: AiDesk) => Promise<AiReply>) => {
      const desk = ai.desk
      if (!desk) return errorResponse(c, 503, 'AI_NOT_CONNECTED', 'Veycord AI is not connected on this installation')
      const reply = await withStore(c, () => ask(desk))
      return reply instanceof Response ? reply : answered(c, reply)
    }
    app.get(`${PREFIX}/ai`, rateLimit('read'), async c => {
      const result = await withStore(c, () => ai.store.aiOverview())
      return result instanceof Response ? result : c.json({ data: { connected: ai.desk !== null, limits: { person: 25, workspace: 50 }, ...result } })
    })
    app.post(`${PREFIX}/ai/switch`, sameOriginMutation, rateLimit('case-write'), validateContentLength, bodyLimitMiddleware, async c => {
      if (new URL(c.req.url).search) throw new ValidationError()
      const body = await parseJson(c)
      if (!isRecord(body) || Object.keys(body).join() !== 'enabled' || typeof body.enabled !== 'boolean') throw new ValidationError()
      const enabled = body.enabled
      if (enabled && !ai.desk) return errorResponse(c, 503, 'AI_NOT_CONNECTED', 'Veycord AI is not connected on this installation')
      const result = await withStore(c, () => ai.store.setAiEnabled(enabled))
      if (result instanceof Response) return result
      if (result === 'denied') return errorResponse(c, 403, 'ACCESS_DENIED', 'Only administrators can turn AI on or off')
      return result === 'done' ? c.json({ data: { enabled } }) : errorResponse(c, 409, 'AUDIT_FULL', 'The activity log of this workspace is full, so this cannot be recorded')
    })
    app.post(`${PREFIX}/ai/briefing`, sameOriginMutation, rateLimit('case-write'), validateContentLength, bodyLimitMiddleware, async c => {
      const { style } = await choices(c, [])
      return run(c, desk => desk.briefing(style))
    })
    app.post(`${PREFIX}/ai/findings/:id`, sameOriginMutation, rateLimit('case-write'), validateContentLength, bodyLimitMiddleware, async c => {
      const id = itemId(c), { ask, style } = await choices(c, ['explain', 'spread', 'gaps', 'report'])
      return run(c, desk => desk.finding(id, ask, style))
    })
    app.post(`${PREFIX}/ai/cases/:id`, sameOriginMutation, rateLimit('case-write'), validateContentLength, bodyLimitMiddleware, async c => {
      const id = itemId(c), { style } = await choices(c, [])
      return run(c, desk => desk.case(id, style))
    })
  }

  if (live) {
    // Not counted against the reading limit, which is for data. It has limits of its own, and the session guard applies.
    app.get(`${PREFIX}/live`, async c => {
      const params = new URL(c.req.url).searchParams, seen = params.get('since'), workspace = c.get('workspaceId'), person = c.get('userId')
      if ([...params.keys()].some(name => name !== 'since') || params.getAll('since').length > 1 || (seen !== null && !LIVE_VERSION.test(seen))) throw new ValidationError()
      if (!workspace || !person) return errorResponse(c, 403, 'ACCESS_DENIED', 'Workspace membership is required')
      const state = await live.wait(workspace, person, seen, c.req.raw.signal)
      if (state) return c.json({ data: state })
      c.header('Retry-After', '30')
      return errorResponse(c, 429, 'RATE_LIMITED', 'Too many screens are open. This one refreshes less often.')
    })
  }

  if (findingAlerts) {
    app.get(`${PREFIX}/finding-alerts`, rateLimit('read'), async c => {
      const result = await withStore(c, () => findingAlerts.store.findingAlerts())
      return result instanceof Response ? result : c.json({ data: { emailAlerts: findingAlerts.emailAlerts, ...result } })
    })
    app.patch(`${PREFIX}/finding-alerts`, sameOriginMutation, rateLimit('case-write'), validateContentLength, bodyLimitMiddleware, async c => {
      if (new URL(c.req.url).search) throw new ValidationError()
      const body = await parseJson(c)
      if (isRecord(body) && Object.keys(body).join() === 'weekly' && typeof body.weekly === 'boolean') {
        const weekly = body.weekly
        const before = await withStore(c, () => findingAlerts.store.findingAlerts())
        if (before instanceof Response) return before
        const saved = await withStore(c, () => findingAlerts.store.setWeeklyEmail(weekly))
        if (saved instanceof Response) return saved
        if (saved && before.weekly && !weekly) findingAlerts.tellReduced?.(c.get('workspaceId') ?? '', 'weekly-off')
        return saved ? c.json({ data: { weekly } }) : errorResponse(c, 409, 'NOT_CHANGED', 'The setting was not changed. An administrator can turn it off five times in 24 hours, while the activity log has room.')
      }
      if (!isRecord(body) || Object.keys(body).join() !== 'level' || !['medium', 'high', 'off'].includes(body.level as string)) throw new ValidationError()
      const level = body.level as FindingEmailLevel
      const before = await withStore(c, () => findingAlerts.store.findingAlerts())
      if (before instanceof Response) return before
      const workspace = c.get('workspaceId') ?? '', reduced = isLower(level, before.level)
      const result = await withStore(c, () => findingAlerts.store.setFindingEmailLevel(level))
      if (result instanceof Response) return result
      if (result && reduced) findingAlerts.tellReduced?.(workspace, level)
      return result ? c.json({ data: { level } }) : errorResponse(c, 409, 'NOT_CHANGED', reduced ? 'The setting was not changed. Emails can be reduced five times in 24 hours, by an administrator, while the activity log has room.' : 'The setting was not changed. Check your administrator access.')
    })
    app.post(`${PREFIX}/finding-alerts/read`, sameOriginMutation, rateLimit('read'), validateContentLength, bodyLimitMiddleware, async c => {
      if (new URL(c.req.url).search) throw new ValidationError()
      const body = await parseJson(c)
      if (!isRecord(body) || Object.keys(body).join() !== 'until' || typeof body.until !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(body.until) || Number.isNaN(Date.parse(body.until))) throw new ValidationError()
      const until = body.until
      const result = await withStore(c, () => findingAlerts.store.readFindingAlerts(until))
      if (result instanceof Response) return result
      return result ? c.json({ data: { read: true } }) : errorResponse(c, 403, 'ACCESS_DENIED', 'Workspace membership is required')
    })
  }

  if (uptime) {
    const adding = new Set<string>()
    const refused = (c: Context, why: 'duplicate' | 'limit' | 'host_limit') => errorResponse(c, 409, 'UPTIME_LIMIT', { duplicate: 'This website is already in the list', limit: 'This workspace has reached its limit. Remove a website to add another.', host_limit: 'This website is already being checked as often as we allow' }[why])
    app.get(`${PREFIX}/uptime`, rateLimit('read'), async c => {
      const result = await withStore(c, () => uptime.store.uptimeOverview())
      return result instanceof Response ? result : c.json({ data: { enabled: uptime.check !== null, emailAlerts: uptime.emailAlerts, ...result } })
    })
    app.post(`${PREFIX}/uptime/monitors`, sameOriginMutation, rateLimit('case-write'), validateContentLength, bodyLimitMiddleware, async c => {
      if (new URL(c.req.url).search) throw new ValidationError()
      if (!uptime.check) return errorResponse(c, 503, 'UPTIME_DISABLED', 'Website monitoring is not switched on for this installation yet')
      const body = await parseJson(c) as Record<string, unknown> | null
      if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).join() !== 'url') throw new ValidationError()
      const url = monitorUrl(body.url)
      if (!url) return errorResponse(c, 400, 'ADDRESS_NOT_ALLOWED', 'Enter a public website address that starts with https:// or http://, without a port, username or password')
      const list = await withStore(c, () => uptime.store.uptimeOverview())
      if (list instanceof Response) return list
      // Saving enforces the limits again. Here they stop a full workspace from still causing visits.
      if (list.monitors.some(monitor => monitor.url === url.href)) return refused(c, 'duplicate')
      if (list.monitors.length >= 10) return refused(c, 'limit')
      const workspace = c.get('workspaceId') ?? ''
      if (adding.has(workspace) || adding.size >= 4) return errorResponse(c, 503, 'CHECKER_UNAVAILABLE', 'Another website is being added right now. Try again in a moment.')
      adding.add(workspace)
      // Checked before saving, so an address we will never visit is explained now instead of looking like an outage later.
      const first = await uptime.check(url.href, true, workspace).finally(() => adding.delete(workspace))
      if (!first || first.outcome === 'unknown') return errorResponse(c, 503, 'CHECKER_UNAVAILABLE', 'The website could not be checked right now. Try again in a minute.')
      if (first.outcome === 'blocked') return errorResponse(c, 400, 'ADDRESS_NOT_ALLOWED', `This website cannot be monitored: ${CHECK_REASONS[first.reason]}.`)
      const id = randomUUID()
      const result = await withStore(c, () => uptime.store.addUptimeMonitor({ id, url: url.href, host: url.hostname }))
      if (result instanceof Response) return result
      if (result === 'added') return c.json({ data: { id, url: url.href } }, 201)
      if (result === 'denied') return errorResponse(c, 403, 'ACCESS_DENIED', 'Only administrators can add a website')
      return refused(c, result)
    })
    app.delete(`${PREFIX}/uptime/monitors/:id`, sameOriginMutation, rateLimit('case-write'), async c => {
      if (new URL(c.req.url).search) throw new ValidationError()
      const id = c.req.param('id')
      if (!isUuid(id)) throw new ValidationError()
      const result = await withStore(c, () => uptime.store.removeUptimeMonitor(id))
      if (result instanceof Response) return result
      return result ? c.json({ data: { removed: true } }) : errorResponse(c, 404, 'NOT_FOUND', 'Website not found')
    })
    app.post(`${PREFIX}/uptime/alerts/read`, sameOriginMutation, rateLimit('read'), validateContentLength, bodyLimitMiddleware, async c => {
      if (new URL(c.req.url).search) throw new ValidationError()
      const body = await parseJson(c) as Record<string, unknown> | null
      if (!body || typeof body !== 'object' || Object.keys(body).join() !== 'newest' || typeof body.newest !== 'string' || !isUuid(body.newest)) throw new ValidationError()
      const newest = body.newest
      const result = await withStore(c, () => uptime.store.readUptimeAlerts(newest))
      if (result instanceof Response) return result
      return result ? c.json({ data: { read: true } }) : errorResponse(c, 403, 'ACCESS_DENIED', 'Workspace membership is required')
    })
  }

  if (team) {
    const freshMfa = (c: Context) => errorResponse(c, 403, 'FRESH_MFA_REQUIRED', 'An administrator must confirm a current authenticator code before changing the team')
    app.get(`${PREFIX}/team`, rateLimit('read'), async c => {
      const result = await withStore(c, () => team.list(c.req.raw))
      if (result instanceof Response) return result
      return result ? c.json({ data: result }) : errorResponse(c, 403, 'ACCESS_DENIED', 'Only administrators can see the team')
    })
    app.post(`${PREFIX}/team/invitations/cancel`, sameOriginMutation, rateLimit('case-write'), validateContentLength, bodyLimitMiddleware, async c => {
      const body = await parseJson(c)
      if (!isRecord(body) || Object.keys(body).join() !== 'email' || !isEmail(body.email)) throw new ValidationError()
      const email = body.email
      const result = await withStore(c, () => team.cancelInvitation(c.req.raw, email))
      if (result instanceof Response) return result
      if (result === null) return freshMfa(c)
      return result ? c.json({ data: { cancelled: true } }) : errorResponse(c, 404, 'NOT_FOUND', 'No open invitation was found for that address')
    })
    app.post(`${PREFIX}/team/members`, sameOriginMutation, rateLimit('case-write'), validateContentLength, bodyLimitMiddleware, async c => {
      const body = await parseJson(c)
      const role = isRecord(body) ? (['admin', 'analyst', 'viewer', 'removed'] as const).find(item => item === body.role) : undefined
      if (!isRecord(body) || Object.keys(body).sort().join() !== 'memberId,role' || typeof body.memberId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(body.memberId) || !role) throw new ValidationError()
      const memberId = body.memberId
      const result = await withStore(c, () => team.changeMember(c.req.raw, memberId, role))
      if (result instanceof Response) return result
      if (result === null) return freshMfa(c)
      return result ? c.json({ data: { role } }) : errorResponse(c, 409, 'NOT_CHANGED', 'That person could not be changed. You cannot change your own access.')
    })
  }

  if(issueInvitation)app.post(`${PREFIX}/invitations`,sameOriginMutation,rateLimit("case-write"),validateContentLength,bodyLimitMiddleware,async c=>{
    if(new URL(c.req.url).search)throw new ValidationError()
    const value=await parseJson(c)
    if(!value||typeof value!=='object'||Array.isArray(value))throw new ValidationError()
    const body=value as Record<string,unknown>
    if(Object.keys(body).some(key=>!['email','role'].includes(key))||!isEmail(body.email)||typeof body.role!=='string'||!['admin','analyst','viewer'].includes(body.role))throw new ValidationError()
    const result=await issueInvitation(c.req.raw,{email:body.email.trim().toLowerCase(),role:body.role as 'admin'|'analyst'|'viewer'})
    if(!result)return errorResponse(c,403,'ACCESS_DENIED','A workspace administrator must verify their authenticator before creating invitations')
    if(result==='limit')return errorResponse(c,429,'INVITATION_LIMIT','This workspace has 50 pending invitations. Wait for some to be used or expire.')
    return c.json({data:result},201)
  })

  app.get(`${PREFIX}/cases/:id/report`, rateLimit("read"), async (c) => {
    if (new URL(c.req.url).search) throw new ValidationError();
    const id = c.req.param("id");
    if (!isUuid(id)) throw new ValidationError();
    const result = await withStore(c, () => store.caseReport(id));
    if (result instanceof Response) return result;
    if (!result) return errorResponse(c, 404, "NOT_FOUND", "Case not found");
    if (result.linkedEvent) result.linkedEvent = { ...result.linkedEvent, user: undefined, srcIp: undefined, attributes: {}, raw: undefined };
    return c.json({ data: result });
  });

  app.post(
    `${PREFIX}/cases`,
    sameOriginMutation,
    rateLimit("case-write"),
    validateContentLength,
    bodyLimitMiddleware,
    async (c) => {
      const input = parseCaseCreate(await parseJson(c));
      const result = await withStore(c, () => store.createCase(input));
      return result instanceof Response
        ? result
        : c.json({ data: result }, 201);
    },
  );

  app.patch(
    `${PREFIX}/findings/:id`,
    sameOriginMutation,
    rateLimit("case-write"),
    validateContentLength,
    bodyLimitMiddleware,
    async (c) => {
      const id = c.req.param("id");
      if (!isUuid(id)) throw new ValidationError();
      const { status } = parseFindingPatch(await parseJson(c));
      const result = await withStore(c, () => store.updateFindingStatus(id, status));
      if (result instanceof Response) return result;
      return result
        ? c.json({ data: result })
        : errorResponse(c, 404, "NOT_FOUND", "Finding not found");
    },
  );

  app.patch(
    `${PREFIX}/cases/:id`,
    sameOriginMutation,
    rateLimit("case-write"),
    validateContentLength,
    bodyLimitMiddleware,
    async (c) => {
      const id = c.req.param("id");
      if (!isUuid(id)) throw new ValidationError();
      const patch = parseCasePatch(await parseJson(c));
      const result = await withStore(c, () => store.updateCase(id, patch));
      if (result instanceof Response) return result;
      return result
        ? c.json({ data: result })
        : errorResponse(c, 404, "NOT_FOUND", "Case not found");
    },
  );

  app.all(PREFIX, (c) =>
    errorResponse(c, 404, "NOT_FOUND", "API route not found"),
  );
  app.all(`${PREFIX}/*`, (c) => {
    const path = new URL(c.req.url).pathname;
    const known =
      path === `${PREFIX}/health` ||
      path === `${PREFIX}/summary` ||
      path === `${PREFIX}/rules` ||
      path === `${PREFIX}/analytics` ||
      path === `${PREFIX}/attack-origins` ||
      path === `${PREFIX}/operations` ||
      path === `${PREFIX}/audit` ||
      path === `${PREFIX}/events` ||
      path === `${PREFIX}/event-counts` ||
      path === `${PREFIX}/findings` ||
      path === `${PREFIX}/source-health` ||
      path === `${PREFIX}/cases` ||
      path === `${PREFIX}/members` ||
      (manageCollector && (path === `${PREFIX}/practice-attack` || path === `${PREFIX}/detection-settings`)) ||
      (manageCollector && (path === `${PREFIX}/sources` || new RegExp(`^${PREFIX}/sources/[^/]+$`).test(path))) ||
      (manageCollector && endpoints && (path === `${PREFIX}/endpoints` || ENDPOINT_PROCESSES.test(path) || ENDPOINT_WRITES.test(path))) ||
      (ai && (path === `${PREFIX}/ai` || AI_WRITES.test(path))) ||
      (uptime && (path === `${PREFIX}/uptime` || UPTIME_WRITES.test(path) || UPTIME_MONITOR.test(path))) ||
      (live && path === `${PREFIX}/live`) ||
      (findingAlerts && (path === `${PREFIX}/finding-alerts` || path === `${PREFIX}/finding-alerts/read`)) ||
      (issueInvitation && path === `${PREFIX}/invitations`) ||
      (team && TEAM_ROUTES.has(path)) ||
      new RegExp(`^${PREFIX}/cases/[^/]+/report$`).test(path) ||
      new RegExp(`^${PREFIX}/findings/[^/]+(?:/story)?$`).test(path) ||
      new RegExp(`^${PREFIX}/cases/[^/]+$`).test(path);
    if (!known)
      return errorResponse(c, 404, "NOT_FOUND", "API route not found");
    c.header(
      "Allow",
      path === `${PREFIX}/events`
        ? "GET, HEAD, POST"
        : path === `${PREFIX}/cases`
          ? "GET, HEAD, POST"
          : new RegExp(`^${PREFIX}/(?:cases/[^/]+/report|findings/[^/]+/story)$`).test(path)
            ? "GET, HEAD"
            : UPTIME_MONITOR.test(path)
              ? "DELETE"
            : UPTIME_WRITES.test(path) || AI_WRITES.test(path) || ENDPOINT_WRITES.test(path) || path === `${PREFIX}/invitations` || path === `${PREFIX}/practice-attack` || path === `${PREFIX}/finding-alerts/read` || path.startsWith(`${PREFIX}/team/`)
              ? "POST"
              : path === `${PREFIX}/detection-settings` || path === `${PREFIX}/finding-alerts`
                ? "GET, HEAD, PATCH"
              : path === `${PREFIX}/sources`
                ? "GET, HEAD, POST"
                : new RegExp(`^${PREFIX}/sources/[^/]+$`).test(path)
                  ? "DELETE"
            : path.startsWith(`${PREFIX}/findings/`)
              ? "PATCH"
            : path.startsWith(`${PREFIX}/cases/`)
              ? "GET, HEAD, PATCH"
              : "GET, HEAD",
    );
    return errorResponse(c, 405, "METHOD_NOT_ALLOWED", "Method not allowed");
  });

  app.notFound((c) =>
    errorResponse(c, 404, "NOT_FOUND", "API route not found"),
  );
  app.onError((error, c) => {
    const status =
      error instanceof ValidationError
        ? 400
        : error instanceof HTTPException &&
            (error.status === 400 || error.status === 401)
          ? error.status
          : 500;
    if (status === 400)
      return errorResponse(
        c,
        400,
        "INVALID_ARGUMENT",
        "Request could not be validated",
      );
    if (status === 401)
      return errorResponse(c, 401, "UNAUTHORIZED", "Authentication required");
    reportTrouble("workspace.request_failed");
    return errorResponse(
      c,
      500,
      "INTERNAL_ERROR",
      "The request could not be completed",
    );
  });

  return app;
}
