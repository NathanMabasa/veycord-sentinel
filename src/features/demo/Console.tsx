import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import React from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bell,
  Check,
  CircleHelp,
  Download,
  FileSearch,
  LockKeyhole,
  Menu,
  Moon,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sun,
} from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import ConsoleSidebar from "./ConsoleSidebar";
import WorkspaceSearch from "./WorkspaceSearch";
import ProjectChecks from "./ProjectChecks";
import { pageFromQuery, pageInfo, type Page } from "./navigation";
import "./console.css";
import "./navigation.css";
import "./redesign.css";
import {
  demoEvents,
  detections,
  initialAlerts,
  type DemoEvent,
  type Severity,
} from "../../data/demo";
type AlertItem = {
  id: string;
  detectionId: string;
  eventId: string;
  severity: Severity;
  status: "New" | "Investigating" | "Resolved";
  time: string;
  title: string;
  host: string;
};
type CaseItem = {
  id: string;
  title: string;
  alertIds: string[];
  note: string;
  status: "Open" | "Closed";
  created: string;
};
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const knownAlertIds = new Set(initialAlerts.map((alert) => alert.id));
const knownDetectionIds = new Set(detections.map((detection) => detection.id));
const knownEventIds = new Set(demoEvents.map((event) => event.id));
const plainEventNames: Record<string, string> = {
  "evt-7f21a0": "A hard-to-read command was run",
  "evt-7f219c": "Several sign-ins failed before one worked",
  "evt-7f217a": "A device tried a rarely used internet address",
  "evt-7f2133": "A new background service was installed",
  "evt-7f20e1": "A large amount of data was sent out",
  "evt-7f20b4": "A sign-in check was denied",
  "evt-7f2089": "A network rule changed",
  "evt-7f204f": "A new scheduled task appeared",
};
const plainDetectionNames: Record<string, string> = {
  "DET-001": "A hard-to-read command was run",
  "DET-002": "Several sign-ins failed before one worked",
  "DET-003": "A device tried a rarely used internet address",
  "DET-004": "A new background service was installed",
};
const plainDetectionAreas: Record<string, string> = {
  "DET-001": "Computer activity",
  "DET-002": "Sign-in activity",
  "DET-003": "Internet activity",
  "DET-004": "Background programs",
};
function plainEventName(event: DemoEvent) {
  return plainEventNames[event.id] ?? event.event;
}
function plainAlertName(alert: AlertItem) {
  const event = demoEvents.find((item) => item.id === alert.eventId);
  return event ? plainEventName(event) : alert.title;
}
function alertStatusLabel(status: AlertItem["status"]) {
  return status === "New" ? "Needs review" : status === "Investigating" ? "Being checked" : "Reviewed";
}
const validAlerts = (value: unknown): value is AlertItem[] =>
  Array.isArray(value) &&
  value.length <= initialAlerts.length &&
  value.every(
    (item) =>
      isRecord(item) &&
      typeof item.id === "string" &&
      knownAlertIds.has(item.id) &&
      typeof item.detectionId === "string" &&
      knownDetectionIds.has(item.detectionId) &&
      typeof item.eventId === "string" &&
      knownEventIds.has(item.eventId) &&
      ["High", "Medium", "Low"].includes(String(item.severity)) &&
      ["New", "Investigating", "Resolved"].includes(String(item.status)) &&
      typeof item.time === "string" &&
      item.time.length <= 40 &&
      typeof item.title === "string" &&
      item.title.length <= 200 &&
      typeof item.host === "string" &&
      item.host.length <= 100,
  );
const validCases = (value: unknown): value is CaseItem[] =>
  Array.isArray(value) &&
  value.length <= 1000 &&
  value.every(
    (item) =>
      isRecord(item) &&
      typeof item.id === "string" &&
      item.id.length <= 100 &&
      typeof item.title === "string" &&
      item.title.length <= 200 &&
      Array.isArray(item.alertIds) &&
      item.alertIds.length <= 100 &&
      item.alertIds.every(
        (id: unknown) => typeof id === "string" && knownAlertIds.has(id),
      ) &&
      typeof item.note === "string" &&
      item.note.length <= 2000 &&
      ["Open", "Closed"].includes(String(item.status)) &&
      typeof item.created === "string",
  );
const validSettings = (
  value: unknown,
): value is { workspace: string; retention: string; dense: boolean } =>
  isRecord(value) &&
  typeof value.workspace === "string" &&
  value.workspace.trim().length > 0 &&
  value.workspace.length <= 40 &&
  ["7 days", "30 days", "90 days"].includes(String(value.retention)) &&
  typeof value.dense === "boolean";
const validSearches = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length <= 100 &&
  value.every((item) => typeof item === "string" && item.length <= 200);
function readDemoState<T>(
  key: string,
  fallback: T,
  validate: (value: unknown) => value is T,
): T {
  try {
    const value = window.localStorage.getItem(`veycord-demo:v1:${key}`);
    if (!value) return fallback;
    const parsed: unknown = JSON.parse(value);
    return validate(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}
function writeDemoState(key: string, value: unknown) {
  try {
    window.localStorage.setItem(
      `veycord-demo:v1:${key}`,
      JSON.stringify(value),
    );
    return true;
  } catch {
    return false;
  }
}
function Chart({ events }: { events: DemoEvent[] }) {
  const buckets = useMemo(() => Array.from({ length: 5 }, (_, index) => {
    const minute = 8 * 60 + 20 + index * 20;
    const label = `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
    const count = events.filter((event) => {
      const [hour, mins] = event.time.split(":").map(Number);
      const eventMinute = hour * 60 + mins;
      return eventMinute >= minute && eventMinute < minute + 20;
    }).length;
    return { label, count };
  }), [events]);
  const maxCount = Math.max(1, ...buckets.map(({ count }) => count));
  return (
    <div
      className="chart-wrap"
      role="img"
      aria-label={`Synthetic event counts in 20 minute buckets: ${buckets.map(({ label, count }) => `${label}, ${count}`).join("; ")}`}
    >
      <div className="event-bars" aria-hidden="true">
        {buckets.map(({ label, count }) => (
          <div className="event-bar-column" key={label}>
            <b>{count}</b>
            <span className="event-bar-track"><i style={{ height: `${Math.max(8, (count / maxCount) * 100)}%` }} /></span>
            <small>{label}</small>
          </div>
        ))}
      </div>
      <p className="chart-footnote">
        Event timestamps grouped into 20 minute intervals. Counts use bundled fixture records.
      </p>
    </div>
  );
}
export default function Console() {
  const [params, setParams] = useSearchParams();
  const page = pageFromQuery(params.get("view"));
  const selectedEvent = demoEvents.find(event => event.id === params.get("event")) ?? null;
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() =>
    readDemoState("sidebar-collapsed", false, (value): value is boolean => typeof value === "boolean"),
  );
  const [commandOpen, setCommandOpen] = useState(false);
  const restoreNavFocus = useRef(true);
  const previousMobileOpen = useRef(false);
  const mainRef = useRef<HTMLElement>(null);
  const locationKey = page + ":" + (selectedEvent?.id ?? "");
  const previousLocation = useRef(locationKey);
  const commandShortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ K" : "Ctrl K";
  function setSelectedEvent(event: DemoEvent | null) {
    const next = new URLSearchParams({ view: pageInfo[page].slug });
    if (event) next.set("event", event.id);
    setParams(next);
  }
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    readDemoState("theme", "light", (value): value is "light" | "dark" => value === "light" || value === "dark"),
  );
  const [storageAvailable, setStorageAvailable] = useState(true);
  const persist = (key: string, value: unknown) => {
    const success = writeDemoState(key, value);
    if (!success) setStorageAvailable(false);
    return success;
  };
  const [search, setSearch] = useState(""),
    [sourceFilter, setSourceFilter] = useState("All sources"),
    [severityFilter, setSeverityFilter] = useState("Any severity"),
    [mobileNav, setMobileNav] = useState(false),
    [alerts, setAlerts] = useState<AlertItem[]>(() =>
      readDemoState("alerts", initialAlerts, validAlerts),
    ),
    [cases, setCases] = useState<CaseItem[]>(() =>
      readDemoState("cases", [], validCases),
    ),
    [settings, setSettings] = useState(() =>
      readDemoState(
        "settings",
        {
          workspace: "Learning workspace",
          retention: "30 days",
          dense: false,
        },
        validSettings,
      ),
    ),
    [toast, setToast] = useState(""),
    [savedSearches, setSavedSearches] = useState<string[]>(() =>
      readDemoState("saved-searches", [], validSearches),
    );
  const navToggleRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    document.title = (selectedEvent ? "Event evidence" : pageInfo[page].label) + " · Demo | Veycord Sentinel";
  }, [page, selectedEvent]);
  useLayoutEffect(() => {
    const navigatingFromDrawer = previousMobileOpen.current && !mobileNav && !restoreNavFocus.current;
    previousMobileOpen.current = mobileNav;
    if (previousLocation.current === locationKey && !navigatingFromDrawer) return;
    previousLocation.current = locationKey;
    mainRef.current?.scrollTo({ top: 0, behavior: "instant" });
    const heading = mainRef.current?.querySelector("h1");
    if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
  }, [locationKey, mobileNav]);
  useEffect(() => { persist("sidebar-collapsed", sidebarCollapsed); }, [sidebarCollapsed]);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() === "k") {
        event.preventDefault();
        restoreNavFocus.current = false;
        setMobileNav(false);
        setCommandOpen(value => !value);
      } else if (event.key.toLowerCase() === "b" && window.innerWidth > 760) {
        const target = event.target;
        if (target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select, dialog[open]"))) return;
        event.preventDefault();
        setSidebarCollapsed(value => !value);
      }
    };
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, []);
  const sidebarRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!mobileNav) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sidebarRef.current?.querySelector<HTMLButtonElement>(".close-nav")?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setMobileNav(false);
      } else if (event.key === "Tab") {
        const controls = Array.from(
          sidebarRef.current?.querySelectorAll<HTMLElement>(
            "a[href], button:not([disabled]), [tabindex='0']",
          ) ?? [],
        ).filter((element) => element.getClientRects().length > 0);
        const first = controls[0],
          last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    const onResize = () => {
      if (window.innerWidth > 760) { restoreNavFocus.current = false; setMobileNav(false); }
    };
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
      document.body.style.overflow = previousOverflow;
      if (restoreNavFocus.current) requestAnimationFrame(() => navToggleRef.current?.focus());
    };
  }, [mobileNav]);
  useEffect(() => {
    persist("alerts", alerts);
  }, [alerts]);
  useEffect(() => {
    persist("cases", cases);
  }, [cases]);
  useEffect(() => {
    persist("settings", settings);
  }, [settings]);
  useEffect(() => {
    persist("saved-searches", savedSearches);
  }, [savedSearches]);
  useEffect(() => {
    persist("theme", theme);
  }, [theme]);
  const events = useMemo(
    () =>
      demoEvents.filter(
        (r) =>
          `${r.event} ${r.source} ${r.host} ${r.severity} ${r.user} ${r.srcIp}`
            .toLowerCase()
            .includes(search.toLowerCase()) &&
          (sourceFilter === "All sources" || r.source === sourceFilter) &&
          (severityFilter === "Any severity" || r.severity === severityFilter),
      ),
    [search, sourceFilter, severityFilter],
  );
  const notify = (s: string) => {
      setToast(s);
      window.setTimeout(() => setToast(""), 2600);
    },
    go = (p: Page) => {
      restoreNavFocus.current = false;
      setParams(p === "Overview" ? {} : { view: pageInfo[p].slug });
      setMobileNav(false);
    };
  const saveSearch = () => {
    if (!search.trim()) return notify("Enter a search term first.");
    if (search.trim().length > 200) return notify("Use 200 characters or fewer for a saved search.");
    if (savedSearches.length >= 100 && !savedSearches.includes(search.trim())) return notify("The limit of 100 saved searches has been reached.");
    setSavedSearches((v) =>
      v.includes(search.trim()) ? v : [...v, search.trim()],
    );
    notify(
      storageAvailable
        ? "Search saved in this browser."
        : "Search saved for this session only.",
    );
  };
  const createCase = (a: AlertItem) => {
    const existing = cases.find((item) => item.alertIds.includes(a.id));
    if (existing) {
      notify(`${a.id} is already linked to ${existing.id}.`);
      go("Cases");
      return;
    }
    const c: CaseItem = {
      id: `CASE-${String(2100 + cases.length).padStart(4, "0")}`,
      title: `Review: ${a.title}`,
      alertIds: [a.id],
      note: "Created from alert queue. Add context after reviewing the evidence.",
      status: "Open",
      created: new Date().toLocaleString(),
    };
    setCases((v) => [c, ...v]);
    setAlerts((v) =>
      v.map((x) => (x.id === a.id ? { ...x, status: "Investigating" } : x)),
    );
    notify(`${c.id} created from ${a.id}.`);
    go("Cases");
  };
  const updateCase = (
    id: string,
    updates: Partial<Pick<CaseItem, "note" | "status">>,
  ) =>
    setCases((items) =>
      items.map((item) => (item.id === id ? { ...item, ...updates } : item)),
    );
  const exportCase = (item: CaseItem) => {
    const blob = new Blob([JSON.stringify(item, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${item.id.toLowerCase()}-synthetic-case.json`;
    link.click();
    URL.revokeObjectURL(url);
    notify(`${item.id} exported as JSON.`);
  };
  const exportData = () => {
    const b = new Blob([JSON.stringify(events, null, 2)], {
        type: "application/json",
      }),
      u = URL.createObjectURL(b),
      a = document.createElement("a");
    a.href = u;
    a.download = "veycord-synthetic-events.json";
    a.click();
    URL.revokeObjectURL(u);
    notify("Synthetic events exported as JSON.");
  };
  const reset = () => {
    setAlerts(initialAlerts);
    setCases([]);
    setSearch("");
    setSourceFilter("All sources");
    setSeverityFilter("Any severity");
    setSettings({
      workspace: "Learning workspace",
      retention: "30 days",
      dense: false,
    });
    setSavedSearches([]);
    go("Overview");
    notify("Demo reset to its original sample state.");
  };
  return (
    <div
      className={`console-shell theme-${theme}${settings.dense ? " is-compact" : ""}${sidebarCollapsed ? " is-sidebar-collapsed" : ""}`}
    >
      <a className="console-skip-link" href="#console-content">Skip to workspace content</a>
      {mobileNav && (
        <button
          aria-label="Close navigation menu"
          tabIndex={-1}
          onClick={() => {
            setMobileNav(false);
            navToggleRef.current?.focus();
          }}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 5,
            border: 0,
            background: "rgba(0,0,0,.55)",
          }}
        />
      )}
      <ConsoleSidebar
        page={page} workspace={settings.workspace} collapsed={sidebarCollapsed} mobileOpen={mobileNav} searchOpen={commandOpen}
        alertCount={alerts.filter(alert => alert.status !== "Resolved").length}
        caseCount={cases.filter(item => item.status === "Open").length}
        sidebarRef={sidebarRef} onToggleCollapse={() => setSidebarCollapsed(value => !value)}
        onClose={() => { restoreNavFocus.current = true; setMobileNav(false); }}
        onNavigate={() => {
          restoreNavFocus.current = false;
          setMobileNav(false);
        }}
      />
      <main id="console-content" className="console-main" ref={mainRef} tabIndex={-1} inert={mobileNav}>
        <header className="console-topbar">
          <button
            className="icon-button nav-toggle"
            ref={navToggleRef}
            onClick={() => { restoreNavFocus.current = true; setMobileNav(true); }}
            aria-label="Open navigation"
            aria-expanded={mobileNav}
            aria-controls="workspace-navigation"
          >
            <Menu size={19} />
          </button>
          <nav className="breadcrumbs" aria-label="Breadcrumb">
            <Link to="/demo">Workspace</Link>
            <span className="breadcrumb-separator" aria-hidden="true">/</span>
            <span aria-current="page">{selectedEvent ? "Event evidence" : pageInfo[page].label}</span>
          </nav>
          <button
            className="global-search global-search-action"
            onClick={() => setCommandOpen(true)}
            aria-label={"Search workspace " + commandShortcut}
            aria-haspopup="dialog"
            aria-keyshortcuts="Control+K Meta+K"
          >
            <Search size={18} aria-hidden="true" />
            <span>Search workspace</span>{' '}
            <kbd>{commandShortcut}</kbd>
          </button>
          <button
            className="icon-button theme-toggle"
            onClick={() => setTheme((value) => (value === "dark" ? "light" : "dark"))}
            aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
          >
            {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <button
            className="icon-button top-help"
            onClick={() => go("Guide")}
            aria-label="Open website security basics"
          >
            <CircleHelp size={18} />
          </button>
        </header>
        <div className="demo-banner">
          <span className="demo-banner-label">Synthetic sample data</span>
          <p>
            {storageAvailable
              ? "Your notes and review choices stay in this browser."
              : "Sample records only. Changes last for this session; browser storage is unavailable."}
          </p>
          <button onClick={reset}>
            Reset demo
          </button>
        </div>
        {selectedEvent ? (
          <EventDetail
            event={selectedEvent}
            onClose={() => setSelectedEvent(null)}
            onAlerts={() => go("Alerts")}
          />
        ) : (
          <Content
            page={page}
            events={events}
            alerts={alerts}
            cases={cases}
            settings={settings}
            setSettings={setSettings}
            theme={theme}
            setTheme={setTheme}
            resetDemo={reset}
            search={search}
            setSearch={setSearch}
            sourceFilter={sourceFilter}
            setSourceFilter={setSourceFilter}
            severityFilter={severityFilter}
            setSeverityFilter={setSeverityFilter}
            saved={savedSearches}
            saveSearch={saveSearch}
            exportData={exportData}
            openEvent={setSelectedEvent}
            markAlert={(id, status) => {
              setAlerts((v) =>
                v.map((a) => (a.id === id ? { ...a, status } : a)),
              );
              notify(`${id} updated.`);
            }}
            createCase={createCase}
            updateCase={updateCase}
            exportCase={exportCase}
            go={go}
            notify={notify}
          />
        )}
        {toast && (
          <div role="status" className="toast">
            <Check size={15} />
            {toast}
          </div>
        )}
      </main>
      <WorkspaceSearch open={commandOpen} onClose={() => setCommandOpen(false)} onNavigate={go}
        onEvent={setSelectedEvent} theme={theme} collapsed={sidebarCollapsed}
        onToggleTheme={() => setTheme((value) => (value === "light" ? "dark" : "light"))}
        onToggleSidebar={() => setSidebarCollapsed(value => !value)} />
    </div>
  );
}
type ContentProps = {
  page: Page;
  events: DemoEvent[];
  alerts: AlertItem[];
  cases: CaseItem[];
  settings: { workspace: string; retention: string; dense: boolean };
  setSettings: (v: {
    workspace: string;
    retention: string;
    dense: boolean;
  }) => void;
  theme: "light" | "dark";
  setTheme: (value: "light" | "dark") => void;
  resetDemo: () => void;
  search: string;
  setSearch: (v: string) => void;
  sourceFilter: string;
  setSourceFilter: (v: string) => void;
  severityFilter: string;
  setSeverityFilter: (v: string) => void;
  saved: string[];
  saveSearch: () => void;
  exportData: () => void;
  openEvent: (e: DemoEvent) => void;
  markAlert: (id: string, status: AlertItem["status"]) => void;
  createCase: (a: AlertItem) => void;
  updateCase: (
    id: string,
    updates: Partial<Pick<CaseItem, "note" | "status">>,
  ) => void;
  exportCase: (item: CaseItem) => void;
  go: (p: Page) => void;
  notify: (s: string) => void;
};
function Content(p: ContentProps) {
  switch (p.page) {
    case "Overview":
      return <Overview {...p} />;
    case "Explore":
      return <Explore {...p} />;
    case "Detections":
      return <DetectionPage {...p} />;
    case "Alerts":
      return <AlertPage {...p} />;
    case "Cases":
      return <CasesPage {...p} />;
    case "Sources":
      return <SourcesPage {...p} />;
    case "Guide":
      return <GuidePage {...p} />;
    case "Settings":
      return <SettingsPage {...p} />;
  }
}
function Heading({
  kicker,
  title,
  subtitle,
  children,
}: {
  kicker: string;
  title: string;
  subtitle: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <div className="heading-kicker">{kicker}</div>
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      {children && <div className="heading-actions">{children}</div>}
    </div>
  );
}
function Metric({
  label,
  value,
  delta,
  detail,
  icon: Icon,
  tone,
}: {
  label: string;
  value: string;
  delta: string;
  detail: string;
  icon: typeof Activity;
  tone: string;
}) {
  return (
    <section className="metric-card">
      <div className="metric-top">
        <span>{label}</span>
        <i className={`metric-icon ${tone}`}>
          <Icon size={16} />
        </i>
      </div>
      <div className="metric-value-row">
        <strong>{value}</strong>
      </div>
      <div className="metric-bottom">
        <span className={`metric-delta ${tone}`}>{delta}</span>
        <span>{detail}</span>
      </div>
    </section>
  );
}
function Overview(p: ContentProps) {
  const open = p.alerts.filter((a) => a.status !== "Resolved"),
    high = open.filter((a) => a.severity === "High").length;
  return (
    <div className="content-area">
      <Heading
        kicker="Website overview"
        title="Web app security overview"
        subtitle="Practice security checks for TinyCart and review separate synthetic computer activity."
      >
        <span className="sample-label">TinyCart practice · no site connected</span>
        <button
          className="button button-secondary"
          onClick={() => p.go("Explore")}
        >
          <Search size={15} /> Review sample activity
        </button>
      </Heading>
      <div className="metric-grid">
        <Metric
          label="Sample records"
          value={String(demoEvents.length)}
          delta="Synthetic"
          detail="Synthetic computer and network logs"
          icon={Activity}
          tone="orange"
        />
        <Metric
          label="Things to review"
          value={String(open.length)}
          delta={`${high} higher concern`}
          detail="Check the sample context"
          icon={ShieldAlert}
          tone="red"
        />
        <Metric
          label="Example checks"
          value={String(detections.length)}
          delta="Linked examples"
          detail="Does not check TinyCart"
          icon={Shield}
          tone="blue"
        />
        <Metric
          label="Higher concern"
          value={String(high)}
          delta="Review sooner"
          detail="Not a confirmed problem"
          icon={AlertTriangle}
          tone="red"
        />
      </div>
      <div className="dashboard-grid overview-grid">
        <section className="panel activity-panel">
          <div className="panel-heading">
            <div>
              <h2>Other sample activity</h2>
          <p>Computer and network examples, separate from TinyCart.</p>
            </div>
          <span className="sample-label">Practice data</span>
          </div>
          <Chart events={demoEvents} />
        </section>
        <section className="panel alert-panel">
          <div className="panel-heading">
            <div>
          <h2>Worth a closer look</h2>
          <p>{open.length} sample items still need review</p>
            </div>
          </div>
          <div className="priority-summary">
            <b>{high}</b>
            <span>higher concern items to check</span>
          </div>
          <PriorityList alerts={p.alerts} go={() => p.go("Alerts")} />
          <button className="panel-link" onClick={() => p.go("Alerts")}>
            See what needs review <ArrowRight size={14} />
          </button>
        </section>
        <section className="panel events-panel">
          <div className="panel-heading">
            <div>
              <h2>Other example activity</h2>
              <p>These synthetic computer and network records are not from TinyCart.</p>
            </div>
            <button className="panel-link" onClick={() => p.go("Explore")}>
              Explore all events <ArrowRight size={14} />
            </button>
          </div>
          <EventTable events={p.events.slice(0, 5)} open={p.openEvent} />
        </section>
        <section className="panel detections-panel">
          <div className="panel-heading">
            <div>
              <h2>Checks used by example records</h2>
              <p>These starter checks do not inspect TinyCart or your code.</p>
            </div>
          </div>
          <div className="detection-list">
            {detections.slice(0, 3).map((r) => (
              <button
                key={r.id}
                className="detection-row"
                onClick={() => p.go("Detections")}
              >
                <span
                  className={`detection-indicator ${r.severity.toLowerCase()}`}
                />
                <span className="detection-copy">
                  <b>{plainDetectionNames[r.id] ?? r.name}</b>
                  <small>
                    {plainDetectionAreas[r.id] ?? r.category} · Example check
                  </small>
                </span>
                <ArrowRight size={14} />
              </button>
            ))}
          </div>
          <button className="panel-link" onClick={() => p.go("Detections")}>
            See all example checks <ArrowRight size={14} />
          </button>
        </section>
      </div>
      <section className="builder-start panel" aria-labelledby="builder-start-title">
        <div className="builder-start-heading">
          <div><span className="eyebrow">SAMPLE SITE · PRACTICE ONLY</span><h2 id="builder-start-title">TinyCart · a sample shop app</h2><p>Use this made-up shop to learn what to check. Veycord has not scanned a site or reviewed code.</p></div>
          <button className="button button-secondary" onClick={() => p.go("Guide")}>Open the plain-English guide <ArrowRight size={14} /></button>
        </div>
        <div className="builder-check-grid">
          <article><span>01 · Sign-in</span><b>Can bots keep guessing passwords?</b><p>Limit repeated login attempts and review unusual bursts.</p></article>
          <article><span>02 · Customer data</span><b>Can one user open someone else’s records?</b><p>Check permissions on every server request that reads or changes data.</p></article>
          <article><span>03 · Private keys</span><b>Could a secret appear in your browser?</b><p>Keep private API keys on the server, out of public code and browser bundles.</p></article>
          <article><span>04 · Error messages</span><b>Do errors reveal how your app works?</b><p>Show visitors a simple message; keep technical details in server logs.</p></article>
        </div>
        <p className="builder-start-footnote"><ShieldCheck size={14} /> These are learning prompts, not scan results. <button className="text-button" onClick={() => p.go("Guide")}>Learn how to check them <ArrowRight size={13} /></button></p>
      </section>
      <div className="console-bottomline">
        <span>Local synthetic workspace</span>
        <span>
          Browser storage only <span className="bottom-sep">/</span>
          <button onClick={() => p.go("Settings")}>Workspace settings</button>
        </span>
      </div>
    </div>
  );
}
function Explore(p: ContentProps) {
  const sources = [
    "All sources",
    ...Array.from(new Set(demoEvents.map((e) => e.source))),
  ];
  return (
    <div className="content-area">
      <Heading
        kicker="Sample activity"
        title="Explore events"
        subtitle="Filter synthetic records and inspect the evidence behind each one."
      >
        <button className="button button-secondary" onClick={p.saveSearch}>
          <Check size={14} /> Save search
        </button>
        <button className="button button-secondary" onClick={p.exportData}>
          <Download size={14} /> Export JSON
        </button>
      </Heading>
      <section className="panel query-panel">
        <label className="query-input">
          <Search size={17} />
          <input
            aria-label="Search sample events"
            maxLength={200}
            autoFocus
        placeholder="Search activity, device, account, IP, or source…"
            value={p.search}
            onChange={(e) => p.setSearch(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") p.saveSearch();
            }}
          />
          <kbd>⌘ ↵ to save</kbd>
        </label>
        <div className="query-filters">
          <label>
            <span>Source</span>
            <select
              aria-label="Filter by source"
              value={p.sourceFilter}
              onChange={(e) => p.setSourceFilter(e.target.value)}
            >
              {sources.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label>
            <span>Severity</span>
            <select
              aria-label="Filter by concern level"
              value={p.severityFilter}
              onChange={(e) => p.setSeverityFilter(e.target.value)}
            >
              {["Any severity", "High", "Medium", "Low"].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <button
            className="clear-filters"
            onClick={() => {
              p.setSearch("");
              p.setSourceFilter("All sources");
              p.setSeverityFilter("Any severity");
            }}
          >
            Clear filters
          </button>
          <span className="result-count">
            {p.events.length} of {demoEvents.length} sample events
          </span>
        </div>
      </section>
      {p.saved.length > 0 && (
        <div className="saved-searches">
          <span>Saved in this browser:</span>
          {p.saved.map((s) => (
            <button key={s} onClick={() => p.setSearch(s)}>
              {s}
            </button>
          ))}
        </div>
      )}
      <section className="panel events-panel full-table">
        <div className="panel-heading">
          <div>
            <h2>Event results</h2>
            <p>Fabricated records for this demonstration.</p>
          </div>
          <span className="sample-label">Sample dataset</span>
        </div>
        <EventTable events={p.events} open={p.openEvent} />
      </section>
    </div>
  );
}
function EventTable({
  events,
  open,
}: {
  events: DemoEvent[];
  open: (e: DemoEvent) => void;
}) {
  if (!events.length)
    return (
      <div className="empty-state">
        <Search size={20} />
        <b>No matching sample events</b>
        <span>Change or clear the filters to see fixture records.</span>
      </div>
    );
  return (
    <div
      className="table-scroll"
      role="region"
      aria-label="Sample event results"
      tabIndex={0}
      aria-describedby="event-table-scroll-help"
    >
      <p id="event-table-scroll-help" className="sr-only">
        Scroll horizontally to review all event fields.
      </p>
      <table>
        <caption className="sr-only">Sample event results</caption>
        <thead>
          <tr>
            <th scope="col">WHEN</th>
            <th scope="col">WHAT HAPPENED</th>
            <th scope="col">WHERE IT CAME FROM</th>
            <th scope="col">DEVICE / SERVER</th>
            <th scope="col">CONCERN</th>
            <th scope="col">RESULT</th>
          </tr>
        </thead>
        <tbody>
          {events.map((r) => (
            <tr key={r.id}>
              <td className="mono">{r.time}</td>
              <td>
                <span
                  className={`event-icon event-${r.severity.toLowerCase()}`}
                >
                  {r.severity === "High" ? (
                    <AlertTriangle size={13} />
                  ) : (
                    <Activity size={13} />
                  )}
                </span>
                <button
                  className="event-open"
                  aria-label={`${plainEventName(r)}, inspect event ${r.id}`}
                  onClick={() => open(r)}
                >
                  {plainEventName(r)}
                </button>
              </td>
              <td>{r.source}</td>
              <td className="mono host-cell">{r.host}</td>
              <td>
                <SeverityBadge value={r.severity} />
              </td>
              <td>{r.outcome}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function SeverityBadge({ value }: { value: Severity }) {
  return (
    <span className={`severity severity-${value.toLowerCase()}`}>
      <i />
      {value}
    </span>
  );
}
function EventDetail({
  event,
  onClose,
  onAlerts,
}: {
  event: DemoEvent;
  onClose: () => void;
  onAlerts: () => void;
}) {
  const rules = detections.filter((r) => r.eventId === event.id);
  return (
    <div className="content-area detail-area">
      <button className="back-link" onClick={onClose}>
        ← Back to results
      </button>
      <div className="detail-header">
        <div>
          <div className="heading-kicker">Event evidence / {event.id}</div>
          <h1>{plainEventName(event)}</h1>
          <p>
            Example activity · {event.timestamp} · {event.source} · {event.host}
          </p>
        </div>
        <SeverityBadge value={event.severity} />
      </div>
      <div className="detail-columns">
        <div className="detail-main">
          <section className="panel detail-panel">
            <div className="panel-heading">
              <div>
                <h2>What this example means</h2>
                <p>{plainEventName(event)}. This is made-up practice data, not a report about your website.</p>
              </div>
              <span className="sample-label">SYNTHETIC</span>
            </div>
            <p className="event-explanation">{event.detail}</p>
            <dl className="field-grid">
              {[
                ["Event ID", event.id],
                ["Timestamp", event.timestamp],
                ["Source", event.source],
                ["Device or server", event.host],
                ["User", event.user],
                ["Source IP", event.srcIp],
                ["Outcome", event.outcome],
                ["Concern level", event.severity],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </section>
          <section className="panel detail-panel raw-panel">
            <div className="panel-heading">
              <div>
                <h2>Raw sample record</h2>
                <p>Fixture JSON stored with this demo dataset.</p>
              </div>
              <button
                className="small-control"
                onClick={() => navigator.clipboard?.writeText(event.raw)}
              >
                Copy JSON
              </button>
            </div>
            <pre>{event.raw}</pre>
          </section>
        </div>
        <aside className="detail-side">
          <section className="panel detail-panel">
            <div className="panel-heading">
              <div>
                <h2>Related example check</h2>
              </div>
            </div>
            {rules.length ? (
              rules.map((r) => (
                <div key={r.id} className="linked-rule">
                  <span className="eyebrow">
                    {r.id} · {plainDetectionAreas[r.id] ?? r.category}
                  </span>
                  <b>{plainDetectionNames[r.id] ?? r.name}</b>
                  <p>{r.rationale}</p>
                    <h3>What you can check</h3>
                  <p>{r.next}</p>
                  <button className="text-button" onClick={onAlerts}>
                    See items to review <ArrowRight size={14} />
                  </button>
                </div>
              ))
            ) : (
              <p className="muted-paragraph">
                No example check is linked to this record.
              </p>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
function PriorityList({ alerts, go }: { alerts: AlertItem[]; go: () => void }) {
  return (
    <div className="priority-list">
      {alerts
        .filter((a) => a.status !== "Resolved")
        .slice(0, 3)
        .map((a) => (
          <button key={a.id} onClick={go}>
            <i className={`severity-dot ${a.severity.toLowerCase()}`} />
                    <span>{plainAlertName(a)}</span>
            <b>{a.time}</b>
          </button>
        ))}
    </div>
  );
}
function AlertPage(p: ContentProps) {
  const [filter, setFilter] = useState<"open" | "all" | "resolved">("open");
  const open = p.alerts.filter((alert) => alert.status !== "Resolved");
  const high = open.filter((alert) => alert.severity === "High").length;
  const investigating = open.filter((alert) => alert.status === "Investigating").length;
  const resolved = p.alerts.length - open.length;
  const visibleAlerts = p.alerts.filter((alert) =>
    filter === "all" ? true : filter === "resolved" ? alert.status === "Resolved" : alert.status !== "Resolved",
  );
  return (
    <div className="content-area">
      <Heading
        kicker="Sample security signals"
        title="Things to review"
        subtitle="These sample signals may deserve a closer look. They do not prove anyone got into an app."
      >
        <span className="sample-label">Made-up practice records</span>
      </Heading>
      <div className="metric-grid workspace-stat-grid">
        <Metric label="Open alerts" value={String(open.length)} delta="Needs review" detail="Unresolved sample alerts" icon={Bell} tone="orange" />
        <Metric label="Higher concern" value={String(high)} delta="Review examples" detail="Not a confirmed problem" icon={AlertTriangle} tone="red" />
        <Metric label="In progress" value={String(investigating)} delta="Being reviewed" detail={`${resolved} resolved in this browser`} icon={Activity} tone="blue" />
      </div>
      <div className="alert-workbench">
        <section className="panel queue-panel">
          <div className="panel-heading queue-heading">
            <div><h2>Items to review</h2><p>{visibleAlerts.length} of {p.alerts.length} made-up examples</p></div>
            <div className="queue-filters" role="group" aria-label="Filter alert queue">
              {(["open", "all", "resolved"] as const).map((item) => (
                <button key={item} className="queue-filter" aria-pressed={filter === item} onClick={() => setFilter(item)}>
                  {item === "open" ? "Needs review" : item === "all" ? "All" : "Reviewed"}
                  <span>{item === "open" ? open.length : item === "all" ? p.alerts.length : resolved}</span>
                </button>
              ))}
            </div>
          </div>
          {visibleAlerts.length ? <div className="table-scroll dashboard-table-scroll">
            <table className="dashboard-table alert-table">
              <thead><tr><th>What happened</th><th>Concern</th><th>Review status</th><th>When</th><th>Device or source</th><th>Next step</th></tr></thead>
              <tbody>{visibleAlerts.map((alert) => {
                const event = demoEvents.find((item) => item.id === alert.eventId)!;
                return <tr key={alert.id}>
                  <td><button className="table-title-button" onClick={() => p.openEvent(event)}>{plainEventName(event)}</button><small>Example signal · {alert.id}</small></td>
                  <td><SeverityBadge value={alert.severity} /></td>
                  <td><span className={`state state-${alert.status.toLowerCase()}`}>{alertStatusLabel(alert.status)}</span></td>
                  <td className="table-time">{alert.time}</td>
                  <td>{alert.host}<small>{event.source}</small></td>
                  <td><div className="table-actions">
                    {alert.status !== "Resolved" ? <>
                      <button className="quiet-action" onClick={() => p.markAlert(alert.id, "Resolved")}>Mark reviewed</button>
                      <button className="quiet-action action-accent" onClick={() => p.createCase(alert)}>Save review note</button>
                    </> : <button className="quiet-action" onClick={() => p.markAlert(alert.id, "New")}>Review again</button>}
                  </div></td>
                </tr>;
              })}</tbody>
            </table>
          </div> : <div className="queue-empty">No alerts match this view.</div>}
        </section>
        <aside className="panel queue-context">
          <div className="panel-heading"><div><h2>What the labels mean</h2><p>Higher concern means check sooner, not confirmed harm.</p></div></div>
          <div className="queue-severity-list">
            {(["High", "Medium", "Low"] as const).map((severity) => {
              const count = open.filter((alert) => alert.severity === severity).length;
              return <div key={severity}><SeverityBadge value={severity} /><span>{severity === "High" ? "Check sooner" : severity === "Medium" ? "Check when you can" : "Lower concern"}</span><b>{count}</b></div>;
            })}
          </div>
          <div className="review-note"><b>Before marking reviewed</b><p>Open the example and ask whether normal work could explain it. One matching rule does not mean an app is compromised.</p></div>
          <button className="panel-link" onClick={() => p.go("Explore")}>Explore sample events <ArrowRight size={14} /></button>
        </aside>
      </div>
    </div>
  );
}
function DetectionPage(p: ContentProps) {
  const [severityFilter, setSeverityFilter] = useState<"All" | Severity>("All");
  const high = detections.filter((rule) => rule.severity === "High").length;
  const medium = detections.filter((rule) => rule.severity === "Medium").length;
  const visibleRules = detections.filter((rule) => severityFilter === "All" || rule.severity === severityFilter);
  return (
    <div className="content-area">
      <Heading
        kicker="Web app checks"
        title="Security checks"
        subtitle="See what each example looks for, why it can matter, and what you can check next."
      >
        <span className="sample-label">Example rules · synthetic matches</span>
      </Heading>
      <div className="metric-grid workspace-stat-grid">
        <Metric label="Example checks" value={String(detections.length)} delta="For learning" detail="Bundled practice set" icon={Shield} tone="blue" />
        <Metric label="Higher concern" value={String(high)} delta="Check with context" detail="Not a confirmed problem" icon={AlertTriangle} tone="red" />
        <Metric label="Linked examples" value={String(detections.filter((rule) => demoEvents.some((event) => event.id === rule.eventId)).length)} delta="Made-up activity" detail="Shown for practice" icon={FileSearch} tone="orange" />
      </div>
      <div className="detection-workbench">
        <section className="panel queue-panel">
          <div className="panel-heading queue-heading">
            <div><h2>Example checks</h2><p>{visibleRules.length} of {detections.length} in this practice set</p></div>
            <div className="queue-filters" role="group" aria-label="Filter detections by severity">
              {(["All", "High", "Medium"] as const).map((item) => <button key={item} className="queue-filter" aria-pressed={severityFilter === item} onClick={() => setSeverityFilter(item)}>{item === "High" ? "Higher concern" : item === "Medium" ? "Some concern" : item}<span>{item === "All" ? detections.length : item === "High" ? high : medium}</span></button>)}
            </div>
          </div>
          <div className="table-scroll dashboard-table-scroll">
            <table className="dashboard-table detection-table">
              <thead><tr><th>What to look for</th><th>Area</th><th>Concern</th><th>Example activity</th><th>What you can check</th></tr></thead>
              <tbody>{visibleRules.map((rule) => {
                const event = demoEvents.find((item) => item.id === rule.eventId)!;
                return <tr key={rule.id}>
                  <td><b>{plainDetectionNames[rule.id] ?? rule.name}</b><small>{rule.description} · {rule.id}</small></td>
                  <td>{plainDetectionAreas[rule.id] ?? rule.category}</td>
                  <td><SeverityBadge value={rule.severity} /></td>
                  <td><button className="table-title-button" onClick={() => p.openEvent(event)}>{event.event}</button><small>{event.source} · {event.time}</small></td>
                  <td className="detection-check">{rule.next}</td>
                </tr>;
              })}</tbody>
            </table>
          </div>
        </section>
        <aside className="panel queue-context">
          <div className="panel-heading"><div><h2>How to use a check</h2><p>These are learning examples, not a scan of your app.</p></div></div>
          <ol className="rule-review-steps"><li><b>See why it appeared</b><span>Read what the example check looks for.</span></li><li><b>Think of a normal explanation</b><span>Updates, mistakes, and expected work can look unusual.</span></li><li><b>Open the example activity</b><span>Review the details before deciding what to do.</span></li></ol>
          <button className="panel-link" onClick={() => p.go("Explore")}>Explore sample events <ArrowRight size={14} /></button>
        </aside>
      </div>
    </div>
  );
}
function CasesPage(p: ContentProps) {
  const [selectedId, setSelectedId] = useState<string | null>(p.cases[0]?.id ?? null);
  const selectedCase = p.cases.find((item) => item.id === selectedId) ?? p.cases[0];
  const openCases = p.cases.filter((item) => item.status === "Open").length;
  const closedCases = p.cases.length - openCases;
  const linkedAlerts = new Set(p.cases.flatMap((item) => item.alertIds)).size;
  const caseTitle = (item: CaseItem) => {
    const alert = p.alerts.find((candidate) => candidate.id === item.alertIds[0]);
    return alert ? plainAlertName(alert) : item.title;
  };
  return (
    <div className="content-area">
      <Heading
        kicker="Saved review notes"
        title="Your review notes"
        subtitle="Keep a short record of what you checked and what still needs an answer. Notes stay in this browser."
      >
        <span className="sample-label">Browser-stored demo cases</span>
      </Heading>
      <div className="metric-grid workspace-stat-grid">
        <Metric label="Review notes" value={String(p.cases.length)} delta="Your workspace" detail="Saved in this browser" icon={FileSearch} tone="blue" />
        <Metric label="In progress" value={String(openCases)} delta="Still checking" detail="Ready to continue" icon={Activity} tone="orange" />
        <Metric label="Linked examples" value={String(linkedAlerts)} delta="Related activity" detail={`${closedCases} completed reviews`} icon={ShieldAlert} tone="slate" />
      </div>
      {selectedCase ? <div className="case-workbench">
        <section className="panel case-index">
          <div className="panel-heading"><div><h2>Saved review notes</h2><p>{p.cases.length} saved {p.cases.length === 1 ? "note" : "notes"}</p></div></div>
          <div className="case-index-list">{p.cases.map((item) => <button key={item.id} className={`case-index-item${item.id === selectedCase.id ? " is-selected" : ""}`} aria-pressed={item.id === selectedCase.id} onClick={() => setSelectedId(item.id)}>
            <span className="case-index-top"><b>{caseTitle(item)}</b><span className={`state state-${item.status.toLowerCase()}`}>{item.status === "Open" ? "In progress" : "Finished"}</span></span>
            <small>{item.id} · {item.alertIds.length} linked {item.alertIds.length === 1 ? "alert" : "alerts"}</small>
            <small>Created {item.created}</small>
          </button>)}</div>
        </section>
        <article className="panel case-detail">
          <div className="case-detail-heading"><div><span className="heading-kicker">{selectedCase.id}</span><h2>{caseTitle(selectedCase)}</h2></div><span className={`state state-${selectedCase.status.toLowerCase()}`}>{selectedCase.status === "Open" ? "In progress" : "Finished"}</span></div>
          <div className="case-detail-meta"><span>{selectedCase.alertIds.length} linked {selectedCase.alertIds.length === 1 ? "alert" : "alerts"}</span><span>Created {selectedCase.created}</span></div>
          <label className="case-note-label" htmlFor={`case-note-${selectedCase.id}`}>What you checked and learned</label>
          <textarea id={`case-note-${selectedCase.id}`} value={selectedCase.note} maxLength={2000} aria-label={`Analyst note for ${selectedCase.id}`} onChange={(event) => p.updateCase(selectedCase.id, { note: event.target.value })} />
          <div className="case-related-alerts"><h3>Related example activity</h3>{selectedCase.alertIds.map((alertId) => {
            const alert = p.alerts.find((item) => item.id === alertId);
            if (!alert) return null;
            const event = demoEvents.find((item) => item.id === alert.eventId);
            return <div className="case-related-item" key={alert.id}><span className={`severity-dot ${alert.severity.toLowerCase()}`} /><span><b>{event ? plainEventName(event) : alert.title}</b><small>{alert.host}{event ? ` · ${event.source}` : ""} · {alert.id}</small></span>{event && <button className="quiet-action" onClick={() => p.openEvent(event)}>See details</button>}</div>;
          })}</div>
          <div className="case-detail-actions"><button className="button button-secondary" onClick={() => p.updateCase(selectedCase.id, { status: selectedCase.status === "Open" ? "Closed" : "Open" })}>{selectedCase.status === "Open" ? "Finish this review" : "Continue reviewing"}</button><button className="button button-secondary" onClick={() => p.exportCase(selectedCase)}><Download size={14} /> Download review note</button></div>
        </article>
      </div> : <div className="panel empty-state case-empty">
        <FileSearch size={24} /><b>No review notes yet</b><span>Save a note when you want to keep checking an example.</span>
        <button className="button button-primary" onClick={() => p.go("Alerts")}>See examples to review <ArrowRight size={14} /></button>
      </div>}
    </div>
  );
}
function SourcesPage(p: ContentProps) {
  const names = Array.from(new Set(demoEvents.map((e) => e.source)));
  return (
    <div className="content-area">
      <Heading
        kicker="Sample data"
        title="Sample sources"
        subtitle="These are bundled fixtures. Automatic source collection is not available in this demo."
      >
        <span className="sample-label">
          Synthetic fixtures · no connections
        </span>
      </Heading>
      <div className="source-callout">
        <LockKeyhole size={17} />
        <p>
          <b>Real telemetry is not accepted by this demo.</b> Hosted collection
          requires individual identity, workspace roles, privacy lifecycle controls
          and operational review. The separate private workspace is a local prototype.
        </p>
      </div>
      <div className="source-list">
        {names.map((name) => (
          <article className="panel source-card" key={name}>
            <span className="source-avatar">{name[0]}</span>
            <div className="source-description">
              <h2>{name}</h2>
              <p>
                {demoEvents.filter((e) => e.source === name).length} synthetic
                records · Example format for learning
              </p>
            </div>
            <span className="source-state">Fixture only</span>
            <button
              className="button button-secondary"
              onClick={() => {
                p.setSourceFilter(name);
                p.go("Explore");
              }}
            >
              View sample <ArrowRight size={13} />
            </button>
          </article>
        ))}
      </div>
    </div>
  );
}
function GuidePage(p: ContentProps) {
  return (
    <div className="content-area">
      <Heading
        kicker="Website security basics"
        title="Practical checks for your web app"
        subtitle="Use this guide while you build. You do not need security jargon to start asking good questions."
      />
      <div className="guide-note">
        <b>Practice guide, not a scan</b>
        <p>Start with a sample site and apply these questions to your own code. This demo is not connected to your website and has not reviewed your files.</p>
      </div>
      <ProjectChecks />
      <div className="guide-grid website-guide-grid">
        {[
          ["1 · Protect sign-in", "Can someone try passwords over and over? Limit repeated login attempts, and make account recovery hard to abuse.", "https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html", "OWASP sign-in guidance"],
          ["2 · Protect each user’s data", "If you change an ID in a URL or API request, could you see another person’s record? Check permissions on the server for every request.", "https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html", "OWASP access-control guidance"],
          ["3 · Keep private keys private", "A key used by your server should never be sent to the browser. If a real key was committed or exposed, revoke it and replace it.", "https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html", "OWASP secrets guidance"],
          ["4 · Make errors safe to show", "Visitors need a helpful message, not a stack trace or secret configuration. Keep detailed errors in protected server logs.", "https://cheatsheetseries.owasp.org/cheatsheets/Error_Handling_Cheat_Sheet.html", "OWASP error-handling guidance"],
        ].map(([title, body, href, link]) => (
          <article className="panel guide-card" key={title}>
            <span className="eyebrow">CHECK IN YOUR PROJECT</span>
            <h2>{title}</h2>
            <p>{body}</p>
            <a href={href} target="_blank" rel="noreferrer">{link} <ArrowRight size={13} /></a>
          </article>
        ))}
      </div>
      <div className="guide-note">
        <b>About the activity pages</b>
        <p>The current examples use synthetic computer and network records to teach basic review. They are not website scan results and do not come from a connected app.</p>
      </div>
      <button className="button button-primary" onClick={() => p.go("Overview")}>
        Back to the sample site overview <ArrowRight size={15} />
      </button>
    </div>
  );
}
function SettingsPage(p: ContentProps) {
  const [draft, setDraft] = useState(p.settings);
  useEffect(() => setDraft(p.settings), [p.settings]);
  return (
    <div className="content-area">
      <Heading
        kicker="Your preferences"
        title="Workspace settings"
        subtitle="Preferences apply to this browser demo only."
      />
      <section className="panel settings-panel">
        <div className="setting-row">
          <div>
            <h2>Workspace name</h2>
            <p>Shown in navigation and page headings.</p>
          </div>
          <input
            aria-label="Workspace name"
            value={draft.workspace}
            maxLength={40}
            onChange={(e) => setDraft({ ...draft, workspace: e.target.value })}
          />
        </div>
        <div className="setting-row">
          <div>
            <h2>Sample retention label</h2>
            <p>Display preference only; bundled fixtures are not deleted.</p>
          </div>
          <select
            aria-label="Sample retention label"
            value={draft.retention}
            onChange={(e) => setDraft({ ...draft, retention: e.target.value })}
          >
            <option>7 days</option>
            <option>30 days</option>
            <option>90 days</option>
          </select>
        </div>
        <div className="setting-row">
          <div>
            <h2>Compact tables</h2>
            <p>Reduce event row height for denser scanning.</p>
          </div>
          <input
            aria-label="Compact tables"
            type="checkbox"
            checked={draft.dense}
            onChange={(e) => setDraft({ ...draft, dense: e.target.checked })}
          />
        </div>
        <div className="settings-warning">
          <LockKeyhole size={16} />
          <span>
            No account system, API keys, audit log, or live data store exists in
            this demo. These preferences do not change product security
            controls.
          </span>
        </div>
        <div className="settings-actions">
          <button
            className="button button-primary"
            onClick={() => {
              p.setSettings(draft);
              p.notify("Workspace preferences applied for this session.");
            }}
          >
            Save preferences
          </button>
          <button
            className="button button-secondary"
            onClick={() => {
              const defaults = {
                workspace: "Learning workspace",
                retention: "30 days",
                dense: false,
              };
              p.setSettings(defaults);
              setDraft(defaults);
              p.notify("Workspace preferences restored.");
            }}
          >
            Restore defaults
          </button>
        </div>
      </section>
      <section className="panel settings-panel">
        <div className="setting-row">
          <div>
            <h2>Dashboard appearance</h2>
            <p>Light or dark theme; saved in this browser.</p>
          </div>
          <button
            className="button button-secondary"
            onClick={() => p.setTheme(p.theme === "dark" ? "light" : "dark")}
          >
            Use {p.theme === "dark" ? "light" : "dark"} theme
          </button>
        </div>
        <div className="setting-row">
          <div>
            <h2>Reset sample activity</h2>
            <p>
              Clear this browser’s cases, alert changes, and saved searches.
            </p>
          </div>
          <button className="button button-secondary" onClick={p.resetDemo}>
            Reset demo data
          </button>
        </div>
      </section>
    </div>
  );
}
