import { isIP } from "node:net";
import type { EndpointProcessQuery, EventInput, EventQuery } from "./data-model.js";

export const MAX_BODY_BYTES = 256 * 1024;
export const MAX_BATCH_EVENTS = 100;
export const MAX_PAGE_LIMIT = 100;
export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_TIME_RANGE_MS = 31 * 24 * 60 * 60 * 1000;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Defaults to the last 24 hours, newest first. */
export function parseEndpointProcessQuery(params: URLSearchParams): EndpointProcessQuery {
  for (const name of params.keys()) if (!["from", "to", "limit", "cursor"].includes(name) || params.getAll(name).length !== 1) throw new ValidationError();
  // A cursor belongs to one exact range, and a default range moves with the clock, so the caller must repeat it.
  if (params.has("cursor") && !(params.has("from") && params.has("to"))) throw new ValidationError();
  const to = params.get("to") ?? new Date().toISOString();
  const end = parseRfc3339(to);
  if (end === null) throw new ValidationError();
  const from = params.get("from") ?? new Date(end - 24 * 60 * 60 * 1000).toISOString();
  const start = parseRfc3339(from);
  const limit = params.get("limit") ?? String(DEFAULT_PAGE_LIMIT);
  if (start === null || start > end || end - start > MAX_TIME_RANGE_MS || !/^[1-9]\d{0,2}$/.test(limit) || Number(limit) > MAX_PAGE_LIMIT) throw new ValidationError();
  return { from: new Date(start).toISOString(), to: new Date(end).toISOString(), limit: Number(limit), cursor: params.get("cursor") ?? undefined };
}

export class ValidationError extends Error {
  constructor() {
    super("Request could not be validated");
    this.name = "ValidationError";
  }
}

/** Refuses invisible and control characters too: PostgreSQL refuses NUL, which would otherwise look like an outage. */
export function isEmail(value: unknown): value is string {
  return typeof value === "string" && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && !/\p{C}/u.test(value);
}

/**
 * Stricter, for addresses strangers type at sign-up. Forms such as `<name@site.com>` or `name@site.com.` would be stored as
 * one address while a mail service delivers them to another, so only the plain form is accepted.
 */
export function isPlainEmail(value: unknown): value is string {
  // The same characters as Better Auth accepts, so an address cannot pass here, use up a daily place and then be refused.
  return isEmail(value) && /^[a-z0-9_'+-]+(?:\.[a-z0-9_'+-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i.test(value) && !/'@/.test(value) && value.indexOf('@') <= 64;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

/** Accept a real RFC 3339 timestamp with explicit offset, rejecting calendar rollovers. */
export function parseRfc3339(value: string): number | null {
  if (value.length > 35) return null;
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|([+-])(\d{2}):(\d{2}))$/.exec(
      value,
    );
  if (!match) return null;
  const [
    ,
    yearRaw,
    monthRaw,
    dayRaw,
    hourRaw,
    minuteRaw,
    secondRaw,
    ,
    zone,
    ,
    offsetHourRaw,
    offsetMinuteRaw,
  ] = match;
  const year = Number(yearRaw);
  const month = Number(monthRaw);
  const day = Number(dayRaw);
  const hour = Number(hourRaw);
  const minute = Number(minuteRaw);
  const second = Number(secondRaw);
  const offsetHour = Number(offsetHourRaw ?? 0);
  const offsetMinute = Number(offsetMinuteRaw ?? 0);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const monthDays =
    month === 2
      ? leap
        ? 29
        : 28
      : [4, 6, 9, 11].includes(month)
        ? 30
        : month >= 1 && month <= 12
          ? 31
          : 0;
  if (
    year === 0 ||
    day < 1 ||
    day > monthDays ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    offsetHour > 23 ||
    offsetMinute > 59
  )
    return null;
  if (zone === "Z" && value.endsWith("z")) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

export function parseEventQuery(
  params: URLSearchParams,
  now = Date.now(),
): EventQuery {
  const allowed = new Set([
    "q",
    "source",
    "severity",
    "from",
    "to",
    "limit",
    "cursor",
  ]);
  for (const key of new Set(params.keys())) {
    if (!allowed.has(key) || params.getAll(key).length !== 1)
      throw new ValidationError();
  }
  const q = params.get("q") ?? undefined;
  const source = params.get("source") ?? undefined;
  const severityRaw = params.get("severity") ?? undefined;
  const severity = severityRaw?.toLowerCase();
  const fromRaw = params.get("from") ?? undefined;
  const toRaw = params.get("to") ?? undefined;
  const limitRaw = params.get("limit") ?? undefined;
  const cursor = params.get("cursor") ?? undefined;
  const fromMs =
    fromRaw === undefined ? now - 24 * 60 * 60 * 1000 : parseRfc3339(fromRaw);
  const toMs = toRaw === undefined ? now : parseRfc3339(toRaw);
  const limit = limitRaw === undefined ? DEFAULT_PAGE_LIMIT : Number(limitRaw);
  if (
    (q !== undefined && (q.length === 0 || !boundedString(q, 120))) ||
    (source !== undefined && (source.length === 0 || !boundedString(source, 80))) ||
    (severity !== undefined && !["high", "medium", "low"].includes(severity)) ||
    (limitRaw !== undefined &&
      (!/^\d+$/.test(limitRaw) ||
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > MAX_PAGE_LIMIT)) ||
    fromMs === null ||
    toMs === null ||
    fromMs > toMs ||
    toMs - fromMs > MAX_TIME_RANGE_MS ||
    (cursor !== undefined && (cursor.length === 0 || !boundedString(cursor, 256)))
  )
    throw new ValidationError();

  return {
    ...(q !== undefined ? { q } : {}),
    ...(source !== undefined ? { source } : {}),
    ...(severity !== undefined
      ? { severity: severity as EventQuery["severity"] }
      : {}),
    from: new Date(fromMs).toISOString(),
    to: new Date(toMs).toISOString(),
    limit,
    ...(cursor !== undefined ? { cursor } : {}),
  };
}

const EVENT_FIELDS = new Set([
  "eventId",
  "timestamp",
  "event",
  "source",
  "host",
  "user",
  "srcIp",
  "severity",
  "outcome",
  "attributes",
  "raw",
]);
function boundedString(
  value: unknown,
  max: number,
  required = false,
): value is string {
  return (
    typeof value === "string" &&
    value.length <= max &&
    // PostgreSQL text and jsonb refuse NUL, so it must be a client error here, not a retryable storage failure.
    !value.includes("\u0000") &&
    // jsonb also refuses half of a surrogate pair.
    !/\p{Surrogate}/u.test(value) &&
    (!required || value.trim().length > 0)
  );
}

function validateAttributes(
  value: unknown,
): value is NonNullable<EventInput["attributes"]> {
  if (!isRecord(value)) return false;
  const entries = Object.entries(value);
  // Values are checked flat before serialising, so deeply nested input is refused instead of exhausting the stack.
  return (
    entries.length <= 32 &&
    entries.every(
      ([key, item]) =>
        boundedString(key, 64) &&
        key.length > 0 &&
        (item === null ||
          typeof item === "boolean" ||
          (typeof item === "number" && Number.isFinite(item)) ||
          boundedString(item, 1024)),
    ) &&
    new TextEncoder().encode(JSON.stringify(value)).byteLength <= 16_384
  );
}

function validateEvent(value: unknown): value is EventInput {
  if (
    !isRecord(value) ||
    Object.keys(value).some((key) => !EVENT_FIELDS.has(key))
  )
    return false;
  const timestamp = value.timestamp;
  return (
    boundedString(value.eventId, 128, true) &&
    boundedString(timestamp, 35, true) &&
    parseRfc3339(timestamp) !== null &&
    boundedString(value.event, 500, true) &&
    boundedString(value.source, 80, true) &&
    // Kept for findings from devices, which are left out where apps are listed.
    !(value.source as string).startsWith('Device: ') &&
    boundedString(value.host, 255, true) &&
    (value.user === undefined || boundedString(value.user, 255)) &&
    (value.srcIp === undefined ||
      (boundedString(value.srcIp, 45, true) && isIP(value.srcIp) !== 0)) &&
    (value.severity === "high" ||
      value.severity === "medium" ||
      value.severity === "low") &&
    (value.outcome === undefined || boundedString(value.outcome, 80)) &&
    (value.attributes === undefined || validateAttributes(value.attributes)) &&
    (value.raw === undefined || (boundedString(value.raw, 16_384) && new TextEncoder().encode(value.raw).byteLength <= 32_768))
  );
}

const FIELD_RULES: [string, (event: Record<string, unknown>) => boolean, string][] = [
  ["eventId", (event) => boundedString(event.eventId, 128, true), "is required: a unique text of at most 128 characters"],
  ["timestamp", (event) => typeof event.timestamp === "string" && parseRfc3339(event.timestamp) !== null, "is required, like 2026-12-27T10:15:00Z"],
  ["event", (event) => boundedString(event.event, 500, true), "is required: a short description of at most 500 characters"],
  ["severity", (event) => ["high", "medium", "low"].includes(event.severity as string), "must be low, medium or high"],
  ["source", (event) => boundedString(event.source, 80, true), "must be the name of your app"],
  ["host", (event) => boundedString(event.host, 255, true), "must be a text of at most 255 characters"],
  ["user", (event) => event.user === undefined || boundedString(event.user, 255), "must be a text of at most 255 characters"],
  ["srcIp", (event) => event.srcIp === undefined || (boundedString(event.srcIp, 45, true) && isIP(event.srcIp) !== 0), "must be an IP address"],
  ["outcome", (event) => event.outcome === undefined || boundedString(event.outcome, 80), "must be a text of at most 80 characters"],
  ["attributes", (event) => event.attributes === undefined || validateAttributes(event.attributes), "must be a flat list of at most 32 short values"],
];

/** Says what to fix, for the person connecting an app. Names fields and never repeats what was sent. Null when all is well. */
export function eventBatchProblem(value: unknown): string | null {
  if (!isRecord(value) || Object.keys(value).length !== 1 || !Array.isArray(value.events)) return 'Send JSON with only one field, "events", which holds a list';
  if (value.events.length < 1 || value.events.length > MAX_BATCH_EVENTS) return `Send between 1 and ${MAX_BATCH_EVENTS} events at a time`;
  const index = value.events.findIndex((event) => !validateEvent(event));
  if (index < 0) return null;
  const event: unknown = value.events[index], place = `Event ${index + 1}`;
  if (!isRecord(event)) return `${place} must be an object`;
  const wrong = FIELD_RULES.find(([, passes]) => !passes(event));
  if (wrong) return `${place}: ${wrong[0]} ${wrong[2]}`;
  if (Object.keys(event).some((key) => !EVENT_FIELDS.has(key))) return `${place} has a field Veycord does not know. Allowed: ${[...EVENT_FIELDS].join(", ")}`;
  return `${place}: raw must be a text of at most 16,384 characters`;
}

export function parseEventBatch(value: unknown): EventInput[] {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== 1 ||
    !Array.isArray(value.events) ||
    value.events.length < 1 ||
    value.events.length > MAX_BATCH_EVENTS ||
    !value.events.every(validateEvent)
  ) {
    throw new ValidationError();
  }
  return value.events.map((event: EventInput) => ({ ...event, timestamp: new Date(event.timestamp).toISOString() }));
}

export type CaseCreateInput = {
  title: string;
  note: string;
  findingId?: string;
};
export function parseCaseCreate(value: unknown): CaseCreateInput {
  if (
    !isRecord(value) ||
    Object.keys(value).some(
      (key) => !["title", "note", "findingId"].includes(key),
    )
  )
    throw new ValidationError();
  if (
    !boundedString(value.title, 200, true) ||
    !boundedString(value.note, 4_000)
  )
    throw new ValidationError();
  if (
    value.findingId !== undefined &&
    (typeof value.findingId !== "string" || !isUuid(value.findingId))
  )
    throw new ValidationError();
  return {
    title: value.title,
    note: value.note,
    ...(typeof value.findingId === "string"
      ? { findingId: value.findingId }
      : {}),
  };
}

export type FindingPatchInput = { status: 'new' | 'investigating' | 'resolved' };
export function parseFindingPatch(value: unknown): FindingPatchInput {
  if (!isRecord(value) || Object.keys(value).length !== 1 || !['new', 'investigating', 'resolved'].includes(String(value.status))) throw new ValidationError();
  return { status: value.status as FindingPatchInput['status'] };
}

export type CasePatchInput = { note?: string; status?: "open" | "closed"; disposition?: 'undetermined'|'benign'|'confirmed'|'escalated'; assigneeId?: string|null; version: number };
export function parseCasePatch(value: unknown): CasePatchInput {
  if (
    !isRecord(value) ||
    Object.keys(value).length === 0 ||
    Object.keys(value).some((key) => !["note", "status", "disposition", "assigneeId", "version"].includes(key))
  )
    throw new ValidationError();
  if (value.note !== undefined && !boundedString(value.note, 4_000))
    throw new ValidationError();
  if (
    value.status !== undefined &&
    value.status !== "open" &&
    value.status !== "closed"
  )
    throw new ValidationError();
  if (!Number.isSafeInteger(value.version) || (value.version as number) < 1) throw new ValidationError();
  if (value.disposition !== undefined && !['undetermined','benign','confirmed','escalated'].includes(String(value.disposition))) throw new ValidationError();
  if (value.assigneeId !== undefined && value.assigneeId !== null && (typeof value.assigneeId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value.assigneeId))) throw new ValidationError();
  return {
    ...(typeof value.note === "string" ? { note: value.note } : {}),
    ...(value.status === "open" || value.status === "closed"
      ? { status: value.status }
      : {}),
    ...(value.disposition === undefined ? {} : { disposition: value.disposition as CasePatchInput['disposition'] }),
    ...(value.assigneeId === undefined ? {} : { assigneeId: value.assigneeId as string|null }),
    version: value.version as number,
  };
}
