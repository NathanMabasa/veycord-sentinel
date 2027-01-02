import { useState, type FormEvent } from "react";
import { inspectUrl, MAX_URL_LENGTH } from "./url-signals";

export default function UrlReview() {
  const [value, setValue] = useState("");
  const [result, setResult] = useState<ReturnType<typeof inspectUrl> | null>(null);
  const [error, setError] = useState("");
  function submit(event: FormEvent) {
    event.preventDefault(); setError(""); setResult(null);
    try { setResult(inspectUrl(value)); } catch (caught) { setError(caught instanceof Error ? caught.message : "Could not check this address."); }
  }
  return <section className="url-review" id="url-review" aria-labelledby="url-review-title">
    <div className="url-review__heading"><div><h2 id="url-review-title">Paste the address</h2></div></div>
    <p>Checked in this browser only. Veycord does not visit the site.</p>
    <form onSubmit={submit}><label htmlFor="url-review-input">Website URL</label><div><input id="url-review-input" type="url" inputMode="url" autoComplete="off" maxLength={MAX_URL_LENGTH} placeholder="https://example.com/account" value={value} onChange={event=>setValue(event.target.value)} required/><button type="submit" className="private-workspace__button is-primary">Review URL</button></div></form>
    {error&&<p className="url-review__error" role="alert">{error}</p>}
    {result&&<div className="url-review__results" aria-live="polite"><h3>This goes to {result.host}</h3><ul>{result.signals.map(signal=><li key={signal.title} data-level={signal.level}><strong>{signal.title}</strong><p>{signal.detail}</p></li>)}</ul><p>This looks at the address only. It does not prove that a site is safe.</p></div>}
  </section>;
}
