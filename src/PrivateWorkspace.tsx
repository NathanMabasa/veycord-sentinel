import { backgroundMark } from "./features/workspace/activity";
import { forgetSession } from "./features/account/session";
import { LoadingShapes } from "./features/workspace/WorkspaceLoading";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import CasesView, { OUTCOMES, type CaseChange, type CaseDrafts } from "./features/workspace/CasesView";
import type { DeviceList } from "./features/workspace/devices";
import EventsView, { type EventRange, type Filters } from "./features/workspace/EventsView";
import FindingsView from "./features/workspace/FindingsView";
import CoverageView from "./features/workspace/overview/CoverageView";
import type { Uptime } from "./features/workspace/uptime";
import ShortTime from "./features/workspace/ShortTime";
import { Link, useLocation } from "react-router-dom";
import { Check, CircleAlert, Database, Plus, RefreshCw, X } from "lucide-react";
import type {
  StoredCase,
  WorkspaceMember,
  EventCounts,
  StoredEvent,
  StoredFinding,
  StoreSummary,
  OperationsStatus,
  AuditEntry,
  WorkspaceAnalytics,
  SourceHealth,
} from "../server/data-model";
import { createPrivateSamples } from "./data/private-samples";
import type { Subject } from "./features/workspace/ai";
import WorkspaceOverview, { type OverviewTarget } from "./features/workspace/overview/WorkspaceOverview";
import ReportView from "./features/workspace/ReportView";
import { clearRecentSearches, readPreferences, rememberSearch, usePreferences } from "./features/workspace/preferences";
import { eventsKey, isAhead, newEvents, usePaced, workKey, type Live } from "./features/workspace/live";
import type { AttackOrigins } from "../server/attack-origins";
import { original, readable } from "./features/workspace/readable";
import { guardBack } from "./features/workspace/leave";
import KeyReminders from "./features/workspace/KeyReminders";
import AppKeys from "./features/account/AppKeys";
import type { RuleSummary } from "./features/workspace/overview/mitre";
import { lastHours } from "./features/workspace/time-range";
import "./private-workspace.css";

const API_BASE = "/api/workspace/v1";
type ApiPage<T> = { data: T[]; page?: { nextCursor: string | null } };
type ApiData<T> = { data: T };
type EventPage = { data: StoredEvent[]; page?: { nextCursor: string | null; live?: string } };
const rangeOf = (filters: Filters): EventRange => filters.range ?? lastHours(filters.hours);
function eventParams(filters: Filters, range: EventRange) {
  const params = new URLSearchParams({ from: range.from, to: range.to });
  if (filters.q.trim()) params.set("q", filters.q.trim());
  if (filters.source) params.set("source", filters.source);
  if (filters.severity) params.set("severity", filters.severity);
  return params;
}

class PrivateApiError extends Error {
  status: number;
  retryAfterSeconds?: number;
  code?: string;

  constructor(status: number, message: string, retryAfterSeconds?: number, code?: string) {
    super(message);
    this.name = "PrivateApiError";
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
    this.code = code;
  }
}

function messageFor(error: unknown) {
  if (error instanceof PrivateApiError) {
    if (error.status === 401) return "Your session has ended. Sign in again to continue.";
    if (error.status === 403) return "Your account does not have access to this. Ask a workspace administrator to check your role.";
    if (error.status === 429) {
      return error.retryAfterSeconds ? `Request limit reached. Wait ${error.retryAfterSeconds} ${error.retryAfterSeconds === 1 ? "second" : "seconds"}, then try again.` : "Request limit reached. Wait a minute, then try again.";
    }
    if (error.status === 404) {
      return "This part of Veycord is not available right now. Try again in a minute.";
    }
    if (error.code === "CASE_CONFLICT") return "Someone else changed this case first, so nothing was saved. Check their version, then save again.";
    if (error.status === 409) {
      return "This workspace has reached its storage limit. An administrator can see what is used under Operations.";
    }
    if (error.status === 503) {
      return "Veycord is unavailable for a moment. Try again in a minute.";
    }
    if (error.status === 400 || error.status === 422) {
      return "That was not accepted. Check what you entered and try again.";
    }
    return "Something went wrong. Try again in a minute.";
  }
  return "Could not reach Veycord. Check your connection and try again.";
}

const READ_TIMEOUT_MS = 15_000;
const WRITE_TIMEOUT_MS = 20_000;

async function fetchWorkspace<T>(
  path: string,
  signal: AbortSignal,
  init?: RequestInit,
  workspaceId?: string,
): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set("Accept", "application/json");
  if (workspaceId) headers.set("x-veycord-workspace-id", workspaceId);
  if (init?.body) headers.set("Content-Type", "application/json");
  for (const [name, value] of Object.entries(backgroundMark())) headers.set(name, value);
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers,
      // A connection that stalls without closing would otherwise leave the page waiting for good.
      // Browsers from before 2024 cannot combine signals, so they go without the time limit.
      signal: "any" in AbortSignal ? AbortSignal.any([signal, AbortSignal.timeout(init?.method ? WRITE_TIMEOUT_MS : READ_TIMEOUT_MS)]) : signal,
      cache: "no-store",
      credentials: "same-origin",
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new PrivateApiError(0, "Network request failed");
  }
  if (!response.ok) {
    const header = response.headers.get("Retry-After") ?? "";
    const retryAfter = /^\d{1,2}$/.test(header) && Number(header) >= 1 && Number(header) <= 60 ? Number(header) : undefined;
    const code = response.status === 409 ? ((await response.json().catch(() => null)) as { error?: { code?: string } } | null)?.error?.code : undefined;
    // Release unread error bodies before surfacing the status to the UI.
    if (!response.bodyUsed) await response.body?.cancel().catch(() => {});
    throw new PrivateApiError(response.status, "Request failed", retryAfter, code);
  }
  try {
    return (await response.json()) as T;
  } catch {
    throw new PrivateApiError(502, "Invalid service response");
  }
}

function isoDate(value: string | null) {
  if (!value) return "No events recorded";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Unknown"
    : new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(date);
}


type WorkspaceView = "overview" | "coverage" | "sources" | "events" | "findings" | "cases" | "reporting" | "operations";
type WorkspaceNavigate = (view: WorkspaceView | OverviewTarget) => void;

export default function PrivateWorkspace({ sessionAccess, view, active, onNavigate, uptime, devices, live, refreshRequest = 0, onExplain }: { active: boolean; live: Live; uptime: Uptime; devices: DeviceList; sessionAccess: { name: string; role: 'admin' | 'analyst' | 'viewer'; workspaceId?: string; workspaceName?: string }; view: WorkspaceView; onNavigate: WorkspaceNavigate; refreshRequest?: number; onExplain?: (subject: Subject) => void }) {
  const administrator = sessionAccess.role === 'admin';
  const canWrite = sessionAccess.role !== 'viewer';
  const requestJson = useCallback(<T,>(path:string,signal:AbortSignal,init?:RequestInit) => fetchWorkspace<T>(path,signal,init,sessionAccess.workspaceId),[sessionAccess.workspaceId]);
  const [sessionEnded, setSessionEnded] = useState(false);
  useEffect(() => { if (sessionEnded) forgetSession(); }, [sessionEnded]);
  const [summary, setSummary] = useState<StoreSummary | null>(null);
  const [operations, setOperations] = useState<OperationsStatus | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [analytics, setAnalytics] = useState<WorkspaceAnalytics | null>(null);
  const [analyticsError, setAnalyticsError] = useState(false);
  const [events, setEvents] = useState<StoredEvent[]>([]);
  const [eventsCursor, setEventsCursor] = useState<string | null>(null);
  const [findings, setFindings] = useState<StoredFinding[]>([]);
  const [moreOpen, setMoreOpen] = useState(false);
  const [sourceHealth, setSourceHealth] = useState<{ enabled: boolean; windowHours: number; sources: SourceHealth[] } | null>(null);
  const [sourceHealthError, setSourceHealthError] = useState(false);
  const [origins, setOrigins] = useState<AttackOrigins | null>(null);
  const [originsError, setOriginsError] = useState(false);
  const [rules, setRules] = useState<RuleSummary[]>([]);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [cases, setCases] = useState<StoredCase[]>([]);
  const [caseDrafts, setCaseDrafts] = useState<CaseDrafts>({});
  const [filters, setFilters] = useState<Filters>(() => ({ q: "", source: "", severity: "", hours: readPreferences().defaultHours }));
  const [wantedFilters, setWantedFilters] = useState<Filters | null>(null);
  const [outdated, setOutdated] = useState(false);
  const [auditError, setAuditError] = useState(false);
  const [eventsReadAt, setEventsReadAt] = useState<string | null>(null);
  const [preferences] = usePreferences();
  const [eventRange, setEventRange] = useState<EventRange | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [findingId, setFindingId] = useState<string | null>(null);
  const [caseId, setCaseId] = useState<string | null>(null);
  const [workspaceState, setWorkspaceState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selectedEvent, setSelectedEvent] = useState<StoredEvent | null>(null);
  const [caseFinding, setCaseFinding] = useState<StoredFinding | null>(null);
  const [members, setMembers] = useState<{ id: string; name: string }[] | null>(null);
  const [caseTitle, setCaseTitle] = useState("");
  const [caseNote, setCaseNote] = useState("");
  const requestRef = useRef<AbortController | null>(null);
  const sequenceRef = useRef(0);
  /** What the lists and figures on screen already include. */
  const shown = useRef<{ work: string | null; stored: string | null }>({ work: null, stored: null });
  const caseDialogRef = useRef<HTMLDialogElement>(null);
  const written = useRef({ cases, drafts: caseDrafts });
  written.current = { cases, drafts: caseDrafts };

  const cancelRequest = useCallback(() => {
    requestRef.current?.abort();
    requestRef.current = null;
    sequenceRef.current += 1;
    setWantedFilters(null);
  }, []);

  useEffect(() => () => cancelRequest(), [cancelRequest]);

  // A result message and open details belong to the page where they were opened.
  useEffect(() => {
    setNotice("");
    if (view !== "findings") setFindingId(null);
    if (view !== "cases") setCaseId(null);
    if (view !== "events") setSelectedEvent(null);
  }, [view]);

  useEffect(() => {
    const dialog = caseDialogRef.current;
    if (!dialog) return;
    if (caseFinding && !dialog.open) dialog.showModal();
    else if (!caseFinding && dialog.open) dialog.close();
  }, [caseFinding]);

  const loadEvents = useCallback(
    async (
      activeFilters: Filters,
      signal: AbortSignal,
      range: EventRange,
      cursor?: string | null,
    ) => {
      const params = eventParams(activeFilters, range);
      params.set("limit", "50");
      if (cursor) params.set("cursor", cursor);
      const result = await requestJson<EventPage>(
        `/events?${params.toString()}`,
        signal,
      );
      return {
        events: Array.isArray(result.data) ? readable(result.data.slice(0, 50)) : [],
        nextCursor: result.page?.nextCursor ?? null,
        readAt: result.page?.live ?? null,
      };
    },
    [],
  );

  const loadCounts = useCallback(async (activeFilters: Filters, range: EventRange, signal: AbortSignal) =>
    requestJson<ApiData<EventCounts>>(`/event-counts?${eventParams(activeFilters, range).toString()}`, signal).then((result) => result.data, (caught) => {
      if (caught instanceof PrivateApiError && (caught.status === 401 || caught.status === 403)) failure.current(caught);
      throw caught;
    }), [requestJson]);

  const showWork = useCallback((nextSummary: StoreSummary, nextFindings: ApiPage<StoredFinding>, nextCases: ApiPage<StoredCase>) => {
    setFindings(Array.isArray(nextFindings.data) ? readable(nextFindings.data.slice(0, 100)) : []);
    // Open findings come first, so one resolved item in the list proves that every open one is in it.
    setMoreOpen(nextSummary.findingCount > nextFindings.data.length && nextFindings.data.every((item) => item.status !== "resolved"));
    const list = Array.isArray(nextCases.data) ? nextCases.data.slice(0, 100) : [];
    // The list holds the 100 newest. A case someone is writing in stays, even when others push it out.
    const { cases: before, drafts } = written.current;
    list.push(...before.filter((item) => drafts[item.id] && drafts[item.id].note !== item.note && !list.some((next) => next.id === item.id)));
    setCases(list);
    setCaseDrafts((current) => Object.fromEntries(list.flatMap((item) => current[item.id] && current[item.id].note !== item.note ? [[item.id, current[item.id]]] : [])));
  }, []);

  const refreshWorkspace = useCallback(
    async (activeFilters = filters, quiet = false) => {
      cancelRequest();
      const controller = new AbortController();
      requestRef.current = controller;
      const sequence = sequenceRef.current;
      const range = rangeOf(activeFilters);
      if (!quiet) {
        setPending("refresh");
        setWorkspaceState((current) => current === "ready" ? current : "loading");
        setError("");
      }
      try {
        const analyticsRequest = requestJson<ApiData<WorkspaceAnalytics>>("/analytics", controller.signal).catch(() => null);
        const sourceHealthRequest = requestJson<ApiData<{ enabled: boolean; windowHours: number; sources: SourceHealth[] }>>("/source-health", controller.signal).catch(() => null);
        const originsRequest = requestJson<ApiData<AttackOrigins>>("/attack-origins", controller.signal).catch(() => null);
        const rulesRequest = requestJson<ApiData<RuleSummary[]>>("/rules", controller.signal).catch(() => null);
        const [nextSummary, eventPage, nextFindings, nextCases, nextOperations, nextAudit, nextAnalytics, nextSourceHealth, nextOrigins, nextRules] = await Promise.all([
          requestJson<ApiData<StoreSummary>>("/summary", controller.signal),
          loadEvents(activeFilters, controller.signal, range),
          requestJson<ApiPage<StoredFinding>>("/findings", controller.signal),
          requestJson<ApiPage<StoredCase>>("/cases", controller.signal),
          administrator ? requestJson<ApiData<OperationsStatus>>("/operations", controller.signal).catch(() => null) : null,
          administrator ? requestJson<ApiPage<AuditEntry>>("/audit", controller.signal).catch(() => null) : null,
          analyticsRequest,
          sourceHealthRequest,
          originsRequest,
          rulesRequest,
        ]);
        if (sequenceRef.current !== sequence) return;
        setSummary(nextSummary.data);
        if (nextOperations) setOperations(nextOperations.data);
        if (nextAudit) setAudit(Array.isArray(nextAudit.data) ? nextAudit.data.slice(0, 100) : []);
        setAuditError(administrator && nextAudit === null);
        setAnalytics(nextAnalytics?.data ?? null);
        setAnalyticsError(nextAnalytics === null);
        setSourceHealth(nextSourceHealth?.data ?? null);
        setSourceHealthError(nextSourceHealth === null);
        setOrigins(nextOrigins?.data ?? null);
        setOriginsError(nextOrigins === null);
        setRules(Array.isArray(nextRules?.data) ? nextRules.data.slice(0, 200) : []);
        setUpdatedAt(new Date().toISOString());
        setOutdated(false);
        setEvents(eventPage.events);
        setEventRange(range);
        setEventsCursor(eventPage.nextCursor);
        setEventsReadAt(eventPage.readAt);
        shown.current = { work: workKey(eventPage.readAt), stored: eventsKey(eventPage.readAt) };
        showWork(nextSummary.data, nextFindings, nextCases);
        setWorkspaceState("ready");
      } catch (caught) {
        // A background refresh may fail quietly, except when access has ended: the data must leave the screen.
        const accessEnded = caught instanceof PrivateApiError && (caught.status === 401 || caught.status === 403);
        if (!controller.signal.aborted && sequenceRef.current === sequence && (!quiet || accessEnded)) {
          // What was already loaded stays readable. reportFailure clears it when access has ended.
          setWorkspaceState((current) => current === "ready" ? current : "error");
          setOutdated(true);
          reportFailure(caught);
        } else if (!controller.signal.aborted && sequenceRef.current === sequence) setOutdated(true);
      } finally {
        if (sequenceRef.current === sequence && !quiet) setPending(null);
      }
    },
    [cancelRequest, filters, loadEvents, requestJson, administrator],
  );

  const failure = useRef(reportFailure);
  failure.current = reportFailure;
  const sessionRefresh = useRef(refreshWorkspace);
  sessionRefresh.current = refreshWorkspace;
  useEffect(() => {
    void sessionRefresh.current();
  },[refreshRequest]);
  // The bell and the device list ask on every page. When they are refused, everything else must be checked too.
  const refused = uptime.refused + devices.refused + live.refused;
  const refusedSeen = useRef(0);
  useEffect(() => {
    // Waits for a save that is under way, because a refresh would cancel it.
    if (sessionEnded || refused <= refusedSeen.current || pending !== null) return;
    refusedSeen.current = refused;
    void sessionRefresh.current();
  }, [refused, pending, sessionEnded]);
  // The server only says that something changed. What changed is read here, the ordinary way and with the ordinary limits.
  const work = usePaced(workKey(live.state?.version), 20_000), paced = usePaced(eventsKey(live.state?.version), 30_000);
  const figures = active && (view === "overview" || view === "sources");
  const stored = figures ? paced : null;
  const due = useRef(false);
  const [again, setAgain] = useState(0);
  // Silence sends no signal, yet it is news: figures age, and an app that stopped sending must show as quiet.
  useEffect(() => {
    if (!figures) return;
    const timer = setInterval(() => { if (document.visibilityState === "visible") { due.current = true; setAgain((value) => value + 1); } }, 5 * 60_000);
    return () => clearInterval(timer);
  }, [figures]);
  useEffect(() => {
    if (workspaceState !== "ready" || !preferences.liveUpdates) return;
    const newWork = isAhead(work, shown.current.work), old = figures && due.current, newFigures = old || isAhead(stored, shown.current.stored);
    // Waits for whatever is running, which may be a save. This runs again when it ends.
    if (pending !== null || (!newWork && !newFigures)) return;
    const controller = new AbortController(), sequence = sequenceRef.current;
    let retry: ReturnType<typeof setTimeout> | undefined;
    void (async () => {
      try {
        const get = <T,>(path: string) => requestJson<T>(path, controller.signal);
        const [nextSummary, nextAnalytics, nextFindings, nextCases, nextSources, nextOrigins] = await Promise.all([
          get<ApiData<StoreSummary>>("/summary"), get<ApiData<WorkspaceAnalytics>>("/analytics"),
          newWork ? get<ApiPage<StoredFinding>>("/findings") : null, newWork ? get<ApiPage<StoredCase>>("/cases") : null,
          newFigures ? get<ApiData<{ enabled: boolean; windowHours: number; sources: SourceHealth[] }>>("/source-health") : null,
          old ? get<ApiData<AttackOrigins>>("/attack-origins") : null,
        ]);
        if (controller.signal.aborted || sequenceRef.current !== sequence) return;
        shown.current = { work: newWork ? work : shown.current.work, stored: isAhead(stored, shown.current.stored) ? stored : shown.current.stored };
        if (old) due.current = false;
        if (nextOrigins) { setOrigins(nextOrigins.data); setOriginsError(false); }
        setSummary(nextSummary.data);
        setAnalytics(nextAnalytics.data); setAnalyticsError(false);
        if (nextFindings && nextCases) showWork(nextSummary.data, nextFindings, nextCases);
        if (nextSources) { setSourceHealth(nextSources.data); setSourceHealthError(false); }
        setUpdatedAt(new Date().toISOString()); setOutdated(false);
      } catch (caught) {
        if (controller.signal.aborted || sequenceRef.current !== sequence) return;
        if (caught instanceof PrivateApiError && (caught.status === 401 || caught.status === 403)) failure.current(caught);
        else { setOutdated(true); retry = setTimeout(() => setAgain((value) => value + 1), Math.max(30, caught instanceof PrivateApiError ? caught.retryAfterSeconds ?? 0 : 0) * 1000); }
      }
    })();
    return () => { controller.abort(); clearTimeout(retry); };
  }, [work, stored, figures, again, pending, workspaceState, preferences.liveUpdates, requestJson, showWork]);
  const arrived = newEvents(eventsReadAt, live.state);
  const showsActivity = active && view === "operations" && administrator && workspaceState === "ready";
  useEffect(() => {
    if (!showsActivity) return;
    const controller = new AbortController();
    requestJson<ApiData<{ id: string; name: string }[]>>("/members", controller.signal).then((result) => setMembers(result.data), () => {});
    return () => controller.abort();
  }, [showsActivity, updatedAt, requestJson]);
  const place = useLocation().key;
  const unsaved = cases.some((item) => caseDrafts[item.id] !== undefined && caseDrafts[item.id].note !== item.note);
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    // Moving to another page of the app gets no browser warning, and iPhones never show one, so the app asks by itself.
    const mayLeave = () => window.confirm("Leave without saving your case notes?");
    const leave = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest("a") : null;
      if (!link || link.target || link.origin !== window.location.origin || link.pathname === window.location.pathname || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (mayLeave()) return;
      event.preventDefault();
      event.stopPropagation();
    };
    // After Back the address has already changed, so staying puts it back.
    const here = { href: window.location.href, path: window.location.pathname, state: window.history.state };
    const back = (event: PopStateEvent) => {
      if (window.location.pathname === here.path || mayLeave()) return;
      event.stopImmediatePropagation();
      window.history.pushState(here.state, "", here.href);
    };
    window.addEventListener("beforeunload", warn);
    const release = guardBack(back);
    document.addEventListener("click", leave, true);
    return () => { window.removeEventListener("beforeunload", warn); release(); document.removeEventListener("click", leave, true); };
  }, [unsaved, place]);

  function reportFailure(caught: unknown) {
    if (caught instanceof PrivateApiError && (caught.status === 401 || caught.status === 403)) {
      cancelRequest();
      if (caught.status === 401) {
        clearRecentSearches();
        setSessionEnded(true);
      }
      setWorkspaceState("error");
      setSummary(null);
      setOperations(null);
      setAudit([]);
      setAnalytics(null);
      setAnalyticsError(false);
      setEvents([]);
      setOrigins(null);
      setOriginsError(false);
      setRules([]);
      setUpdatedAt(null);
      setEventsCursor(null);
      setFindings([]);
      setSourceHealth(null);
      setSourceHealthError(false);
      setCases([]);
      setCaseDrafts({});
      setSelectedEvent(null);
      setCaseFinding(null);
      setPending(null);
    }
    setError(messageFor(caught));
  }

  function showEvents(next: Partial<Filters>) {
    onNavigate("events");
    void runEventQuery({ q: "", source: "", severity: "", hours: filters.hours, ...next });
  }

  function openFinding(id: string) {
    setFindingId(id);
    onNavigate("findings");
  }

  async function runEventQuery(next: Filters) {
    if (![1,24,168,720].includes(next.hours)) { setError("Choose a supported event time range."); return; }
    if (sessionEnded) return;
    cancelRequest();
    const controller = new AbortController();
    requestRef.current = controller;
    const sequence = sequenceRef.current;
    const range = rangeOf(next);
    if (next.q && next.q !== filters.q) rememberSearch(next.q);
    setWantedFilters(next);
    setPending("events");
    setError("");
    try {
      const page = await loadEvents(next, controller.signal, range);
      if (sequenceRef.current !== sequence) return;
      setEventRange(range);
      setFilters(next);
      setEvents(page.events);
      setEventsReadAt(page.readAt);
      setEventsCursor(page.nextCursor);
    } catch (caught) {
      if (!controller.signal.aborted && sequenceRef.current === sequence) reportFailure(caught);
    } finally {
      if (sequenceRef.current === sequence) {
        setPending(null);
        setWantedFilters(null);
      }
    }
  }

  async function loadMoreEvents() {
    if (sessionEnded || !eventsCursor) return;
    cancelRequest();
    const controller = new AbortController();
    requestRef.current = controller;
    const sequence = sequenceRef.current;
    setPending("events-more");
    setError("");
    try {
      const range = eventRange;
      if (!range) return;
      const page = await loadEvents(filters, controller.signal, range, eventsCursor);
      if (sequenceRef.current !== sequence) return;
      setEvents((current) => [...current, ...page.events.filter((item) => !current.some((existing) => existing.id === item.id))]);
      setEventsCursor(page.nextCursor);
    } catch (caught) {
      if (!controller.signal.aborted && sequenceRef.current === sequence) reportFailure(caught);
    } finally {
      if (sequenceRef.current === sequence) setPending(null);
    }
  }

  async function addSyntheticSamples() {
    if (sessionEnded) return;
    cancelRequest();
    const controller = new AbortController();
    requestRef.current = controller;
    const sequence = sequenceRef.current;
    setPending("samples");
    setError("");
    setNotice("");
    const payload = createPrivateSamples();
    try {
      const result = await requestJson<ApiData<{ accepted: number; duplicates: number; findings: number }>>(
        "/events",
        controller.signal,
        { method: "POST", body: JSON.stringify({ events: payload }) },
      );
      if (sequenceRef.current !== sequence) return;
      const accepted = result.data?.accepted ?? 0;
      const duplicates = result.data?.duplicates ?? 0;
      setNotice(`Synthetic sample request complete: ${accepted} accepted, ${result.data?.findings ?? 0} findings created, ${duplicates} duplicates.`);
      await refreshWorkspace(filters);
    } catch (caught) {
      if (!controller.signal.aborted && sequenceRef.current === sequence) {
        reportFailure(caught);
      }
    } finally {
      if (sequenceRef.current === sequence) setPending(null);
    }
  }

  async function createCase(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sessionEnded || !caseFinding) return;
    const title = caseTitle.trim();
    if (!title) return;
    cancelRequest();
    const controller = new AbortController();
    requestRef.current = controller;
    const sequence = sequenceRef.current;
    setPending("create-case");
    setError("");
    try {
      const created = await requestJson<ApiData<StoredCase>>("/cases", controller.signal, {
        method: "POST",
        body: JSON.stringify({ title, note: caseNote.trim(), findingId: caseFinding.id }),
      });
      if (sequenceRef.current !== sequence) return;
      // Shown at once: a search started straight afterwards replaces the refresh below.
      setCases((items) => [created.data, ...items.filter((item) => item.id !== created.data.id)]);
      setCaseFinding(null);
      setCaseTitle("");
      setCaseNote("");
      setNotice("Case created and linked to the finding.");
      setPending(null);
      // Quiet, so a refresh that fails cannot look like a case that was not saved.
      void refreshWorkspace(filters, true);
    } catch (caught) {
      if (!controller.signal.aborted && sequenceRef.current === sequence) {
        reportFailure(caught);
      }
    } finally {
      if (sequenceRef.current === sequence) setPending(null);
    }
  }

  async function triageFinding(finding: StoredFinding, status: StoredFinding["status"]) {
    if (sessionEnded || !canWrite) return;
    cancelRequest();
    const controller = new AbortController();
    requestRef.current = controller;
    const sequence = sequenceRef.current;
    setPending(`finding:${finding.id}`);
    setError("");
    try {
      const result = await requestJson<ApiData<StoredFinding>>(
        `/findings/${encodeURIComponent(finding.id)}`,
        controller.signal,
        { method: "PATCH", body: JSON.stringify({ status }) },
      );
      if (sequenceRef.current !== sequence) return;
      setFindings((items) => items.map((current) => (current.id === result.data.id ? readable(result.data) : current)));
      setNotice(status === "resolved" ? `Resolved: ${finding.name}.` : status === "investigating" ? `Investigating: ${finding.name}.` : `Reopened: ${finding.name}.`);
    } catch (caught) {
      if (!controller.signal.aborted && sequenceRef.current === sequence) reportFailure(caught);
    } finally {
      if (sequenceRef.current === sequence) setPending(null);
    }
  }

  const [membersChanged, setMembersChanged] = useState(0);
  async function updateCase(item: StoredCase, status = item.status, change?: CaseChange) {
    if (sessionEnded) return;
    cancelRequest();
    const controller = new AbortController();
    requestRef.current = controller;
    const sequence = sequenceRef.current;
    setPending(`case:${item.id}`);
    setError("");
    try {
      const result = await requestJson<ApiData<StoredCase>>(
        `/cases/${encodeURIComponent(item.id)}`,
        controller.signal,
        {
          method: "PATCH",
          body: JSON.stringify(change ? { ...change, version: item.version } : { note: caseDrafts[item.id]?.note ?? item.note, status, version: item.version }),
        },
      );
      if (sequenceRef.current !== sequence) return;
      const updated = result.data;
      setCases((items) => items.map((current) => (current.id === updated.id ? updated : current)));
      // Notes that are still being written stay, because only the name or the outcome was saved.
      if (!change) setCaseDrafts(({ [updated.id]: _saved, ...others }) => others);
      if (item.status !== updated.status) {
        setSummary((current) => current ? {
          ...current,
          openCaseCount: Math.max(0, current.openCaseCount + (updated.status === "open" ? 1 : -1)),
        } : current);
      }
      setNotice(change ? ("disposition" in change ? `Outcome saved: ${OUTCOMES[updated.disposition].toLowerCase()}.` : updated.assigneeName ? `Assigned to ${updated.assigneeName}.` : "Assigned to nobody.") : status === item.status ? "Case notes saved." : `Case ${status}.`);
      void refreshOperationsAndAudit();
    } catch (caught) {
      if (!controller.signal.aborted && sequenceRef.current === sequence) {
        if (change && "assigneeId" in change && caught instanceof PrivateApiError && caught.status === 404) {
          setError("That person is no longer in this workspace, so the case stays as it was.");
          setMembersChanged((times) => times + 1);
        } else reportFailure(caught);
        if (caught instanceof PrivateApiError && caught.code === "CASE_CONFLICT") {
          setPending(null);
          void refreshWorkspace(filters, true);
        }
      }
    } finally {
      if (sequenceRef.current === sequence) setPending(null);
    }
  }

  async function refreshOperationsAndAudit() {
    if (!administrator) return;
    const { signal } = new AbortController();
    const sequence = sequenceRef.current;
    // The change is already saved. A figure that cannot be refreshed must not look like a failed save.
    const optional = <T,>(path: string) => requestJson<T>(path, signal).catch((caught: unknown) => {
      if (caught instanceof PrivateApiError && (caught.status === 401 || caught.status === 403) && sequenceRef.current === sequence) reportFailure(caught);
      return null;
    });
    const [nextOperations, nextAudit, nextAnalytics] = await Promise.all([
      optional<ApiData<OperationsStatus>>("/operations"), optional<ApiPage<AuditEntry>>("/audit"), optional<ApiData<WorkspaceAnalytics>>("/analytics"),
    ]);
    if (sequenceRef.current !== sequence) return;
    if (nextOperations) setOperations(nextOperations.data);
    if (nextAudit) setAudit(Array.isArray(nextAudit.data) ? nextAudit.data.slice(0, 100) : []);
    if (nextAnalytics) { setAnalytics(nextAnalytics.data); setAnalyticsError(false); }
  }

  const sources = useMemo(
    () => [...new Set([...(sourceHealth?.sources.map((item) => item.source) ?? []), ...events.map((event) => original(event).source)])].sort(),
    [events, sourceHealth],
  );
  // On a small screen open details are modal, which would freeze any other page shown over this hidden one.
  const selectedFinding = (active && findings.find((item) => item.id === findingId)) || null;
  const selectedCase = (active && cases.find((item) => item.id === caseId)) || null;
  const openEvent = active ? selectedEvent : null;
  // Searching may replace a running search or refresh, but never a change that is being saved.
  const saving = pending !== null && !["refresh", "events", "events-more"].includes(pending);
  const message = error ? <p className="private-workspace__message is-error" role="alert"><CircleAlert size={17} aria-hidden="true" />{error}</p>
    : notice ? <p className="private-workspace__message is-success" role="status"><Check size={17} aria-hidden="true" />{notice}</p> : null;
  const panelOpen = Boolean((view === "findings" && selectedFinding) || (view === "cases" && selectedCase) || (view === "events" && openEvent));
  const connectionLabel = "Workspace data unavailable";
  // A disconnected app leaves the list once its last events are a day old.
  const connected = (sourceHealth?.sources ?? []).filter((item) => item.credentialStatus !== "revoked" || item.eventsLast24Hours > 0);
  const reloadSources = () => { requestJson<ApiData<{ enabled: boolean; windowHours: number; sources: SourceHealth[] }>>("/source-health", new AbortController().signal).then((result) => { setSourceHealth(result.data); setSourceHealthError(false); }, () => setSourceHealthError(true)); };
  const sourceKeyLabel = (status: SourceHealth['credentialStatus']) => ({ active: 'Key active', expired: 'Key expired', revoked: 'Disconnected', unmanaged: 'No managed key' })[status];

  return (
    <section className="private-workspace" id="workspace-overview" aria-label="Private investigation workspace">
      {workspaceState === "error" && <header className="private-workspace__header">
        <div className="private-workspace__connection" role="status">
          <Database size={18} aria-hidden="true" />
          <span>{connectionLabel}</span>
        </div>
      </header>}

      {/* While details are open they may cover the page, so the message is shown inside them instead. */}
      <div className="private-workspace__status">{!(panelOpen && workspaceState === "ready") && message}</div>

      {workspaceState === "loading" ? <LoadingShapes /> : workspaceState === "error" ? (
        <section className="private-workspace__empty" aria-labelledby="private-data-state-title">
          <div className="private-workspace__empty-symbol"><Database size={27} /></div>
          <h2 id="private-data-state-title">{sessionEnded ? "Sign in again" : "Workspace data is unavailable"}</h2>
          <p>{sessionEnded ? "This happens after an hour away or 12 hours in all, and keeps your workspace private. Your saved work is still here." : "Try again in a moment."}</p>
          {sessionEnded ? <Link className="private-workspace__button is-primary" to="/account" state={{ page: window.location.hash }}>Sign in</Link> : <button className="private-workspace__button is-secondary" type="button" onClick={()=>void refreshWorkspace()} disabled={pending!==null}><RefreshCw size={16}/>Try again</button>}
        </section>
      ) : (
        <div className="private-workspace__content">
          {view === "overview" && <WorkspaceOverview summary={summary} findings={findings} moreOpen={moreOpen} sourceHealth={sourceHealth} sourceHealthError={sourceHealthError} analytics={analytics} analyticsError={analyticsError} origins={origins} originsError={originsError} uptime={uptime} devices={devices} admin={administrator} briefing={Boolean(onExplain)} updatedAt={updatedAt} outdated={outdated} refreshing={pending === "refresh"}
            reminders={administrator && <KeyReminders sources={sourceHealth?.sources ?? []} />} onNavigate={onNavigate} onToday={() => { if (saving) onNavigate("events"); else showEvents({ hours: 24 }); }} onFinding={openFinding} onApp={(source) => { if (!saving) showEvents({ hours: 24, source }); }} onPick={(from, to) => { if (!saving) showEvents({ hours: 24, range: { from, to } }); }} onRefresh={() => { if (!sessionEnded && pending === null) void refreshWorkspace(); }} />}

          {view === "coverage" && <CoverageView rules={rules} findings={findings} origins={origins} originsError={originsError} onFindings={() => onNavigate("findings")} />}

          {view === "reporting" && workspaceState === "ready" && <section className="private-workspace__section" aria-label="Report"><ReportView workspaceName={sessionAccess.workspaceName ?? "This workspace"} generatedBy={sessionAccess.name} summary={summary} findings={findings} moreOpen={moreOpen} cases={cases} sources={sourceHealth?.enabled ? sourceHealth.sources : null} analytics={analytics} origins={origins} rules={rules} /></section>}

          {view === "sources" && administrator && <KeyReminders sources={sourceHealth?.sources ?? []} here />}

          {view === "sources" && <section className="wk-list" aria-label="Sources">
            {administrator && <div className="wk-tools"><button className="wk-primary" type="button" onClick={() => onNavigate("start")}>Connect an app</button></div>}
            {sourceHealthError ? <p className="wk-empty" role="status">Your apps could not be loaded. Refresh the page to try again.</p>
              : !sourceHealth?.enabled ? <p className="wk-empty">Event receiving is switched off on this installation. The person who runs it can switch it on.</p>
              : connected.length ? <table className="wk-table is-sources"><caption className="sr-only">Apps and tools that send events</caption>
                <thead><tr><th scope="col">Name</th><th scope="col">Last 24 hours</th><th scope="col">Last event received</th><th scope="col">Key</th></tr></thead>
                <tbody>{connected.map((item) => <tr key={item.source}><td className="wk-main"><strong>{item.source}</strong></td>
                  <td>{item.eventsLast24Hours ? `${item.eventsLast24Hours.toLocaleString()} ${item.eventsLast24Hours === 1 ? "event" : "events"}` : <span className="wk-warn">Quiet</span>}</td>
                  <td className="wk-time">{item.lastEventAt ? <ShortTime value={item.lastEventAt} /> : "No events yet"}</td>
                  <td className={item.credentialStatus === "expired" || item.credentialStatus === "revoked" ? "wk-warn" : undefined}>{sourceKeyLabel(item.credentialStatus)}</td></tr>)}</tbody></table>
              : <p className="wk-empty">Nothing is sending events yet.</p>}
          </section>}
          {view === "sources" && administrator && sessionAccess.workspaceId && <AppKeys key={sessionAccess.workspaceId} workspaceId={sessionAccess.workspaceId} onChanged={reloadSources} />}

          {view === "events" && <EventsView events={events} filters={filters} wanted={wantedFilters ?? filters} range={eventRange} sources={sources} loading={pending === "events" || pending === "refresh"} locked={saving} more={Boolean(eventsCursor)} admin={administrator} status={message} selected={openEvent} arrived={filters.range ? 0 : arrived}
            onSelect={setSelectedEvent} onQuery={(next) => void runEventQuery(next)} onMore={() => void loadMoreEvents()} onSamples={() => void addSyntheticSamples()} loadCounts={loadCounts} />}

          {view === "findings" && <FindingsView workspaceId={sessionAccess.workspaceId!} findings={findings} moreOpen={moreOpen} total={summary?.findingCount ?? findings.length} selected={selectedFinding} onSelect={setFindingId} busy={pending !== null} canWrite={canWrite} status={message}
            onTriage={(finding, status) => void triageFinding(finding, status)} onCreateCase={(finding) => { setCaseFinding(finding); setCaseTitle(`Review: ${finding.name}`); setCaseNote(""); }} caseId={cases.find((item) => item.findingId === selectedFinding?.id)?.id ?? null} onOpenCase={(id) => { setCaseId(id); onNavigate("cases"); }} onExplain={onExplain} onSearch={(host) => { if (!saving) showEvents({ q: host.slice(0, 120) }); }} />}

          {view === "cases" && <CasesView cases={cases} findings={findings} drafts={caseDrafts} onNote={(id, note) => setCaseDrafts((drafts) => ({ ...drafts, [id]: { note, from: drafts[id]?.from ?? cases.find((item) => item.id === id)?.note ?? "" } }))} selected={selectedCase} onSelect={setCaseId} saving={pending === `case:${caseId}`} busy={pending !== null} canWrite={canWrite} status={message}
            onSave={(item, status) => void updateCase(item, status)} onChange={(item, change) => void updateCase(item, item.status, change)} membersChanged={membersChanged} loadMembers={async () => (await requestJson<ApiData<WorkspaceMember[]>>("/members", new AbortController().signal)).data} onExplain={onExplain} onFinding={openFinding} />}

          {view === "operations" && administrator && <section className="private-workspace__section private-workspace__operations" aria-labelledby="private-operations-title">
            <div className="private-workspace__section-heading">
              <div><h2 id="private-operations-title">Capacity</h2></div>
            </div>
            {operations ? <>
              <dl className="private-workspace__operation-grid">
                <div><dt>Events</dt><dd>{operations.usage.eventCount.toLocaleString()} / {operations.limits.maxEvents.toLocaleString()}</dd></div>
                <div><dt>Stored event data</dt><dd>{formatBytes(operations.usage.eventBytes)} / {formatBytes(operations.limits.maxEventBytes)}</dd></div>
                <div><dt>Cases</dt><dd>{operations.usage.caseCount.toLocaleString()} / {operations.limits.maxCases.toLocaleString()}</dd></div>
                <div><dt>Activity log entries</dt><dd>{operations.usage.auditCount.toLocaleString()} / {operations.limits.maxAuditEntries.toLocaleString()}</dd></div>
                <div><dt>Events are kept for</dt><dd>{operations.limits.retentionDays} days</dd></div>
                <div><dt>Older than that</dt><dd>{operations.retention.eligibleEvents.toLocaleString()} events</dd></div>
                <div><dt>Kept for a case</dt><dd>{operations.retention.heldEvents.toLocaleString()} events</dd></div>
              </dl>
              <p className="private-workspace__operation-caveat">Events from before {isoDate(operations.retention.cutoff)} are removed by the next clean-up. Events that belong to a case stay for as long as the case. If the space runs out first, the oldest failed sign-ins make room, except those that led to a finding or are in a case.</p>
            </> : <p className="private-workspace__operation-caveat">Operations status is not available yet.</p>}
          </section>}

          {view === "operations" && administrator && <section className="private-workspace__section private-workspace__audit" aria-labelledby="private-audit-title">
            <div className="private-workspace__section-heading"><div><h2 id="private-audit-title">Activity log</h2></div></div>
            {auditError && audit.length > 0 && <p className="private-workspace__operation-caveat" role="status">The log could not be refreshed, so newer entries may be missing. Refresh to try again.</p>}
            {audit.length ? <ol className="private-workspace__audit-list">
              {audit.map((entry) => <li key={entry.id}>
                <div><strong>{activityText(entry)}</strong><time dateTime={entry.occurredAt}>{isoDate(entry.occurredAt)}</time></div>
                <span>{entry.action === "member.left" && typeof entry.details.email === "string" ? entry.details.email : entry.actor === "user" ? personName(entry.details.actorId, members) : entry.actor === "operator-service" ? "Service operator" : entry.actor === "collector" ? "Connected app" : entry.actor === "endpoint" ? "Device" : "Maintenance"}</span>
                {entry.resourceId && !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(entry.resourceId) && <code>{entry.resourceId}</code>}
              </li>)}
            </ol> : <p className="private-workspace__operation-caveat">{auditError ? "The log could not be loaded. Refresh to try again." : "Nothing yet. Changes your team makes are listed here."}</p>}
          </section>}

        </div>
      )}

      <dialog ref={caseDialogRef} className="private-workspace__case-dialog" onCancel={() => setCaseFinding(null)} onClose={() => setCaseFinding(null)} aria-labelledby="private-create-case-title">
          {caseFinding && <>
            <div className="private-workspace__dialog-heading"><div><h2 id="private-create-case-title">Create a case</h2></div><button className="private-workspace__icon-button" type="button" aria-label="Close create case dialog" onClick={() => setCaseFinding(null)}><X size={19} /></button></div>
            <p className="private-workspace__dialog-context">This case will be linked to <strong>{caseFinding.name}</strong>.</p>
            <form onSubmit={createCase}>
              <label htmlFor="private-case-title">Case title</label>
              <input id="private-case-title" autoFocus value={caseTitle} maxLength={200} onChange={(event) => setCaseTitle(event.target.value)} required />
              <label htmlFor="private-case-note">Initial note <span>(optional)</span></label>
              <textarea id="private-case-note" value={caseNote} maxLength={4000} onChange={(event) => setCaseNote(event.target.value)} />
              {error && <p className="private-workspace__dialog-error" role="alert">{error}</p>}
              <div className="private-workspace__dialog-actions"><button className="private-workspace__button is-secondary" type="button" onClick={() => setCaseFinding(null)}>Cancel</button><button className="private-workspace__button is-primary" type="submit" disabled={pending !== null}><Plus size={16} /> Create case</button></div>
            </form>
          </>}
      </dialog>

    </section>
  );
}

function formatBytes(value: number) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  return `${(value / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function personName(id: unknown, members: { id: string; name: string }[] | null) {
  if (members === null) return "Someone in your team";
  return members.find((member) => member.id === id)?.name ?? "Someone not in the team list";
}

function activityText(entry: AuditEntry): string {
  const { findingEmails, failedSignInThreshold, madeRoom, weeklyEmail } = entry.details;
  if (madeRoom) return "Oldest failed sign-ins removed to make room";
  if (typeof weeklyEmail === "boolean") return `Weekly summary turned ${weeklyEmail ? "on" : "off"}`;
  if (findingEmails === "off") return "Finding emails turned off";
  if (findingEmails) return `Finding emails set to ${findingEmails === "high" ? "high only" : "medium and above"}`;
  if (failedSignInThreshold) return `Failed sign-ins before a finding set to ${failedSignInThreshold}`;
  return auditActionLabel(entry.action);
}

function auditActionLabel(action: AuditEntry["action"]): string {
  switch (action) {
    case "events.ingested": return "Events received";
    case "case.created": return "Case created";
    case "case.updated": return "Case updated";
    case "retention.applied": return "Old events removed";
    case "limits.updated": return "Workspace limits updated";
    case "collector.issued": return "App key created";
    case "collector.revoked": return "App key ended";
    case "case.reported": return "Case report created";
    case "finding.triaged": return "Finding status changed";
    case "endpoint.code_issued": return "Device code created";
    case "endpoint.enrolled": return "Device enrolled";
    case "endpoint.approved": return "Device approved";
    case "endpoint.revoked": return "Device access revoked";
    case "uptime.added": return "Website added to uptime checks";
    case "uptime.removed": return "Website removed from uptime checks";
    case "member.invited": return "Colleague invited";
    case "member.invite_cancelled": return "Invitation cancelled";
    case "member.joined": return "Colleague joined";
    case "member.left": return "Colleague left";
    case "member.changed": return "Member role changed";
    case "member.removed": return "Member removed";
    case "ai.enabled": return "Veycord AI turned on";
    case "ai.disabled": return "Veycord AI turned off";
  }
}
