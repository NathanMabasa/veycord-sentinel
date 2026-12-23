import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ArrowRight, Check, Copy, Pause, Play } from "lucide-react";
import { Link } from "react-router-dom";

// Every value on this page is synthetic. It illustrates the product's shape, not real telemetry.
const feedEvents = [
  { name: "auth.login_succeeded", detail: "user=amara · source=shop-web" },
  { name: "http.request_rejected", detail: "path=/admin · status=403" },
  { name: "wp.plugin_activated", detail: "plugin=contact-form · site=blog" },
  { name: "auth.login_failed", detail: "user=thabo · reason=password" },
  { name: "user.role_changed", detail: "role=administrator · user=guest-4", flagged: true },
  { name: "auth.mfa_enrolled", detail: "user=amara · method=totp" },
  { name: "http.request_rejected", detail: "path=/wp-login.php · status=429" },
  { name: "auth.login_succeeded", detail: "user=lerato · source=shop-web" },
];
const chartSeed = [3, 4, 2, 5, 6, 4, 3, 7, 5, 4, 6, 8, 5, 3, 4, 6, 7, 5, 4, 3, 5, 6, 4, 5];
const chartRows = 8;
const visibleFeed = 5;
const tickMs = 1800;
const feedStartSeconds = 9 * 3600 + 41 * 60;

function feedTime(position: number) {
  const total = feedStartSeconds + position * 6;
  return [Math.floor(total / 3600) % 24, Math.floor(total / 60) % 60, total % 60].map((part) => String(part).padStart(2, "0")).join(":");
}

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(() => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return reduced;
}

function CopyCommand({ label, command }: { label: string; command: string }) {
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(""), 3000);
    return () => window.clearTimeout(timer);
  }, [message]);
  async function copy() {
    setMessage("");
    let next: string;
    try { await navigator.clipboard.writeText(command); next = "Copied."; }
    catch { next = "Copy unavailable. Select the text instead."; }
    window.setTimeout(() => setMessage(next), 50);
  }
  return (
    <div className="vs-terminal">
      <div className="vs-terminal__bar">
        <span>{label}</span>
        <button type="button" onClick={() => void copy()}><Copy size={14} aria-hidden="true" />Copy<span className="vs-visually-hidden"> {label}</span></button>
      </div>
      <pre tabIndex={0} aria-label={`${label} command`}><code>{command}</code></pre>
      <p className="vs-terminal__status" role="status">{message}</p>
    </div>
  );
}

const collectorCommand = `curl -X POST "$SENTINEL_URL/api/collector/v1/events" \\
  -H "Authorization: Bearer $COLLECTOR_KEY" \\
  -H "Content-Type: application/json" \\
  -d @sentinel-connection-check.json`;

export function LiveRail() {
  const reducedMotion = usePrefersReducedMotion();
  const [paused, setPaused] = useState(false);
  const [tick, setTick] = useState(0);
  const running = !paused && !reducedMotion;
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setTick((value) => value + 1), tickMs);
    return () => window.clearInterval(timer);
  }, [running]);

  const feed = Array.from({ length: visibleFeed }, (_, index) => ({ ...feedEvents[(tick + index) % feedEvents.length], time: feedTime(tick + index) })).reverse();
  const flagged = feed.find((event) => event.flagged);
  const columns = chartSeed.map((_, index) => chartSeed[(tick + index) % chartSeed.length]);

  return (
    <section className="vs-rail" aria-label="Product preview">
      <div className="vs-rail__controls">
        {!reducedMotion && (
          <button type="button" className="vs-rail__toggle" onClick={() => setPaused((value) => !value)}>
            {paused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
            {paused ? "Play preview" : "Pause preview"}
          </button>
        )}
      </div>
      <div className="vs-rail__tiles">
        <article className="vs-tile">
          <h2><b>Events.</b> Selected app activity, counted as it arrives.</h2>
          <Link to="/platform/data-pipelines" className="vs-more">How events arrive <ArrowRight size={14} aria-hidden="true" /></Link>
          <div className="vs-panel vs-pixels" aria-hidden="true">
            <span className="vs-panel__label">Events per minute</span>
            <div className="vs-pixels__grid">
              {columns.map((height, column) => (
                <span key={column} className="vs-pixels__col">
                  {Array.from({ length: chartRows }, (_, row) => <i key={row} className={chartRows - row <= height ? "is-on" : undefined} />)}
                </span>
              ))}
            </div>
          </div>
        </article>
        <article className="vs-tile">
          <h2><b>Findings.</b> Rules flag the event that needs a look.</h2>
          <Link to="/platform/investigations" className="vs-more">How findings work <ArrowRight size={14} aria-hidden="true" /></Link>
          <div className="vs-panel vs-feed">
            <span className="vs-panel__label">Live events</span>
            <ol>
              {feed.map((event) => (
                <li key={`${event.time}-${event.name}`} className={event.flagged ? "is-flagged" : undefined}>
                  <time>{event.time}</time>
                  <span><b>{event.name}</b><small>{event.detail}</small></span>
                  {event.flagged && <em>Review</em>}
                </li>
              ))}
            </ol>
            <p className={`vs-feed__note${flagged ? " is-visible" : ""}`}>
              {flagged ? "A user was given administrator access. Confirm who made the change." : "No finding in this window."}
            </p>
          </div>
        </article>
        <article className="vs-tile">
          <h2><b>Cases.</b> Evidence, status and notes kept together.</h2>
          <Link to="/product" className="vs-more">How cases work <ArrowRight size={14} aria-hidden="true" /></Link>
          <div className="vs-panel vs-case" aria-hidden="true">
            <span className="vs-panel__label">CASE-2104 · Administrator added</span>
            <ul>
              <li className="is-done"><Check size={13} />Event linked as evidence</li>
              <li className="is-done"><Check size={13} />Account owner contacted</li>
              <li><i />Confirm the change was planned</li>
              <li><i />Close with a note</li>
            </ul>
          </div>
        </article>
        <article className="vs-tile">
          <h2><b>Connect.</b> HTTP API or the WordPress plugin.</h2>
          <Link to="/integrations" className="vs-more">See integrations <ArrowRight size={14} aria-hidden="true" /></Link>
          <div className="vs-panel vs-log" aria-hidden="true">
            <span className="vs-panel__label">Collector</span>
            <code><b>POST</b> /api/collector/v1/events</code>
            <code><span className="is-ok">202</span> accepted 3 events</code>
            <code><span className="is-ok">202</span> accepted 1 event</code>
            <code><span className="is-warn">429</span> retry after 5s</code>
            <code><span className="is-ok">202</span> accepted 2 events</code>
          </div>
        </article>
      </div>
    </section>
  );
}

const tourSteps = [
  {
    id: "connect",
    tab: "Connect",
    title: "Send the events you choose.",
    body: "Create a source-bound collector key, keep it on your server and post a synthetic check first. The key can only add events for its own source.",
    link: { to: "/connections/http", label: "Read the setup guide" },
  },
  {
    id: "review",
    tab: "Review",
    title: "See why an event matters.",
    body: "Each finding names the rule that matched, shows the event behind it and says what to check next, in plain English.",
    link: { to: "/platform/investigations", label: "How investigations work" },
  },
  {
    id: "follow-up",
    tab: "Follow up",
    title: "Keep the decision on record.",
    body: "Open a case, link the evidence and close it with a note, so the next person can see what was checked and why.",
    link: { to: "/product", label: "Explore the platform" },
  },
] as const;

function TourPanel({ step }: { step: (typeof tourSteps)[number]["id"] }) {
  if (step === "connect") return <CopyCommand label="Send a check event" command={collectorCommand} />;
  if (step === "review") return (
    <div className="vs-panel vs-detail">
      <span className="vs-panel__label">Finding · Needs review</span>
      <code>user.role_changed · role=administrator · source=shop-web</code>
      <dl>
        <div><dt>What happened</dt><dd>A user account was given administrator access.</dd></div>
        <div><dt>Why it matters</dt><dd>An administrator can change settings, users and data.</dd></div>
        <div><dt>Check next</dt><dd>Confirm who made the change and whether it was planned.</dd></div>
      </dl>
    </div>
  );
  return (
    <div className="vs-panel vs-timeline">
      <span className="vs-panel__label">CASE-2104 · Timeline</span>
      <ol>
        <li><time>09:41</time>Finding opened from user.role_changed</li>
        <li><time>09:52</time>Evidence linked: 1 event, 1 rule</li>
        <li><time>10:05</time>Note: change requested by the shop owner</li>
        <li><time>10:07</time>Closed as expected activity</li>
      </ol>
    </div>
  );
}

export function ProductTour() {
  const [active, setActive] = useState(0);
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const keys: Record<string, number> = { ArrowRight: active + 1, ArrowLeft: active - 1, Home: 0, End: tourSteps.length - 1 };
    if (!(event.key in keys)) return;
    event.preventDefault();
    const next = (keys[event.key] + tourSteps.length) % tourSteps.length;
    setActive(next);
    tabs.current[next]?.focus();
  }
  return (
    <section className="vs-section vs-tour" aria-labelledby="tour-title">
      <h2 id="tour-title" className="vs-heading"><b>Follow one event from your app to a decision.</b> Pick a step to see what Veycord shows you.</h2>
      <div className="vs-tour__tabs" role="tablist" aria-label="Product steps" onKeyDown={onKeyDown}>
        {tourSteps.map((item, index) => (
          <button
            key={item.id}
            ref={(element) => { tabs.current[index] = element; }}
            type="button"
            role="tab"
            id={`tour-tab-${item.id}`}
            aria-selected={index === active}
            aria-controls={`tour-panel-${item.id}`}
            tabIndex={index === active ? 0 : -1}
            onClick={() => setActive(index)}
          >
            <span aria-hidden="true">0{index + 1}</span>{item.tab}
          </button>
        ))}
      </div>
      {tourSteps.map((item, index) => (
        <div key={item.id} className="vs-tour__panel" role="tabpanel" id={`tour-panel-${item.id}`} aria-labelledby={`tour-tab-${item.id}`} hidden={index !== active}>
          <div className="vs-tour__copy">
            <h3>{item.title}</h3>
            <p>{item.body}</p>
            <Link to={item.link.to} className="vs-more">{item.link.label} <ArrowRight size={14} aria-hidden="true" /></Link>
          </div>
          <TourPanel step={item.id} />
        </div>
      ))}
    </section>
  );
}
