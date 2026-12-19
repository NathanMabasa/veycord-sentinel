import { useState, type FormEvent } from "react";

type Signal = { title: string; detail: string; level: "review" | "info" };
const MAX_URL_LENGTH = 2048;
const sensitiveNames = /(?:token|secret|password|passwd|session|auth|api[_-]?key|credential)/i;
const redirectNames = /^(?:url|uri|next|redirect|return|return_to|continue|dest|destination)$/i;

function inspectUrl(raw: string): Signal[] {
  const value = raw.trim();
  if (!value || value.length > MAX_URL_LENGTH) throw new Error(`Enter a URL up to ${MAX_URL_LENGTH} characters.`);
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("Enter a complete URL, including https:// or http://."); }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Only HTTP and HTTPS URLs can be reviewed.");

  const signals: Signal[] = [];
  const add = (title: string, detail: string, level: Signal["level"] = "review") => signals.push({ title, detail, level });
  if (url.protocol === "http:") add("Unencrypted scheme", "HTTP does not protect the URL path or query in transit.");
  else add("HTTPS scheme", "The URL uses HTTPS. This text-only check cannot verify its certificate.", "info");
  if (url.username || url.password) add("Credentials in URL", "User information is embedded in the address; remove it before sharing.");
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || /^(?:127\.|10\.|192\.168\.|169\.254\.)/.test(host) || /^172\.(?:1[6-9]|2\d|3[01])\./.test(host) || host === "::1" || host.startsWith("fc") || host.startsWith("fd")) {
    add("Local or private host", "This address appears to target a local or private network host.");
  }
  if (host.startsWith("xn--") || host.split(".").some(label => label.startsWith("xn--"))) add("Internationalized hostname", "The hostname contains a punycode label; check for lookalike characters.");
  if (url.port) add("Explicit port", `The address specifies port ${url.port}; confirm this is expected.`);
  if (url.hostname.split(".").length > 5) add("Many hostname levels", "The hostname has more than five labels; check which domain is registered.");
  let sensitive = 0;
  let redirects = 0;
  url.searchParams.forEach((_value, key) => { if (sensitiveNames.test(key)) sensitive++; if (redirectNames.test(key)) redirects++; });
  if (sensitive) add("Sensitive parameter names", `${sensitive} query parameter name${sensitive === 1 ? "" : "s"} may carry credentials or session data. Values are not shown.`);
  if (redirects) add("Redirect parameter", `${redirects} query parameter name${redirects === 1 ? "" : "s"} may control a redirect; validate its destination server-side.`);
  if (!signals.some(signal => signal.level === "review")) add("No obvious structure concerns", "No listed URL structure signals were found. This does not establish that the destination is safe.", "info");
  return signals;
}

export default function UrlReview() {
  const [value, setValue] = useState("");
  const [signals, setSignals] = useState<Signal[] | null>(null);
  const [error, setError] = useState("");
  function submit(event: FormEvent) {
    event.preventDefault(); setError(""); setSignals(null);
    try { setSignals(inspectUrl(value)); } catch (caught) { setError(caught instanceof Error ? caught.message : "Could not review this URL."); }
  }
  return <section className="url-review" id="url-review" aria-labelledby="url-review-title">
    <div className="url-review__heading"><div><span className="private-workspace__eyebrow">BROWSER-LOCAL REVIEW</span><h2 id="url-review-title">Analyze a URL</h2></div></div>
    <p>Check the address for common structural warning signs. The URL is analyzed in this browser only; Sentinel does not visit the site or send the address anywhere.</p>
    <form onSubmit={submit}><label htmlFor="url-review-input">Website URL</label><div><input id="url-review-input" type="url" inputMode="url" autoComplete="off" maxLength={MAX_URL_LENGTH} placeholder="https://example.com/account" value={value} onChange={event=>setValue(event.target.value)} required/><button type="submit" className="private-workspace__button is-primary">Review URL</button></div></form>
    {error&&<p className="url-review__error" role="alert">{error}</p>}
    {signals&&<div className="url-review__results" aria-live="polite"><h3>Review signals</h3><ul>{signals.map((signal,index)=><li key={`${signal.title}-${index}`} data-level={signal.level}><strong>{signal.title}</strong><span>{signal.detail}</span></li>)}</ul><p>Structure review only. It does not check DNS, TLS, page content, reputation, redirects, or prove that a site is safe.</p></div>}
  </section>;
}
