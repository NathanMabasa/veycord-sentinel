import { useRef, useState } from "react";
import { FileCode2, FolderSearch, RotateCcw, ShieldCheck } from "lucide-react";
import {
  PROJECT_CHECK_LIMITS,
  PROJECT_CHECK_RULES,
  scanProjectFiles,
  TINYCART_SAMPLE_FILES,
  validateProjectSelection,
  type ProjectCheckResult,
} from "./project-checks";
import "./project-checks.css";

const formatBytes = (bytes: number) => `${Math.ceil(bytes / 1024)} KiB`;

export default function ProjectChecks() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [results, setResults] = useState<ProjectCheckResult[] | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const [sampleMode, setSampleMode] = useState(false);
  const [filesChecked, setFilesChecked] = useState(0);

  const clear = () => {
    setResults(null);
    setMessage("");
    setError("");
    setSampleMode(false);
    setFilesChecked(0);
    if (inputRef.current) inputRef.current.value = "";
  };

  const runSample = () => {
    setError("");
    setSampleMode(true);
    setFilesChecked(TINYCART_SAMPLE_FILES.length);
    setResults(scanProjectFiles(TINYCART_SAMPLE_FILES));
    setMessage("Checked 3 authored TinyCart sample files. These are synthetic examples, not your project.");
  };

  const runSelectedFiles = async (selected: FileList | null) => {
    if (selected && selected.length > PROJECT_CHECK_LIMITS.files) {
      if (inputRef.current) inputRef.current.value = "";
      setResults(null);
      setMessage("");
      setFilesChecked(0);
      setSampleMode(false);
      setError(`Choose no more than ${PROJECT_CHECK_LIMITS.files} files at a time. No files were checked.`);
      return;
    }
    const files = Array.from(selected ?? []);
    if (inputRef.current) inputRef.current.value = "";
    setError("");
    setMessage("");
    setResults(null);
    setFilesChecked(0);
    setSampleMode(false);

    if (files.length === 0) return;
    const selection = validateProjectSelection(files);
    if (!selection.valid) {
      const messages = {
        "too-many": `Choose no more than ${PROJECT_CHECK_LIMITS.files} files at a time. No files were checked.`,
        "none-supported": "No supported source files were selected. Choose JavaScript, TypeScript, HTML, Vue, Svelte, or PHP files.",
        "file-too-large": `${selection.fileName ?? "A selected file"} is larger than ${formatBytes(PROJECT_CHECK_LIMITS.fileBytes)}. Remove it and try again. No files were checked.`,
        "total-too-large": `The selected source files total more than ${formatBytes(PROJECT_CHECK_LIMITS.totalBytes)}. Choose a smaller set. No files were checked.`,
      };
      setError(messages[selection.reason]);
      return;
    }

    setChecking(true);
    setMessage("Checking selected files in this browser…");
    try {
      const source = await Promise.all(selection.supported.map(async (file) => ({ name: file.name, content: await file.text() })));
      const findings = scanProjectFiles(source);
      setResults(findings);
      setFilesChecked(selection.supported.length);
      setMessage(`Checked ${selection.supported.length} source ${selection.supported.length === 1 ? "file" : "files"}${selection.skipped ? `; skipped ${selection.skipped} unsupported ${selection.skipped === 1 ? "file" : "files"}` : ""}. Source text was read in this browser only.`);
    } catch {
      setError("A selected file could not be read. Choose accessible text source files and try again.");
    } finally {
      setChecking(false);
    }
  };

  return (
    <section className="project-check panel" aria-labelledby="project-check-title">
      <header className="project-check-heading">
        <span className="project-check-icon" aria-hidden="true"><FolderSearch size={19} /></span>
        <div>
          <h2 id="project-check-title">Check a few project files</h2>
          <p>Try the sample first, or choose source files from your web app.</p>
        </div>
      </header>

      <div className="project-check-privacy">
        <ShieldCheck size={17} aria-hidden="true" />
        <p><b>Files stay in this browser.</b> Veycord does not upload or save the source text. This early check looks for a few patterns; it is not a full security scan.</p>
      </div>

      <div className="project-check-actions">
        <button className="button button-primary" type="button" onClick={runSample} disabled={checking}>
          <FileCode2 size={16} /> Try TinyCart sample code
        </button>
        <button className="button button-secondary" type="button" onClick={() => inputRef.current?.click()} disabled={checking}>
          {checking ? "Checking files…" : "Choose source files"}
        </button>
        {(results !== null || error) && <button className="project-check-reset" type="button" onClick={clear} disabled={checking}><RotateCcw size={14} /> Clear results</button>}
        <input
          ref={inputRef}
          className="project-check-file-input"
          type="file"
          multiple
          accept=".js,.jsx,.ts,.tsx,.html,.vue,.svelte,.php,.json"
          aria-label="Choose source files to check"
          disabled={checking}
          onChange={(event) => void runSelectedFiles(event.currentTarget.files)}
        />
      </div>

      <p className="project-check-limits">Up to {PROJECT_CHECK_LIMITS.files} files · {formatBytes(PROJECT_CHECK_LIMITS.fileBytes)} per file · {formatBytes(PROJECT_CHECK_LIMITS.totalBytes)} total · source code, package.json, Vite config</p>

      {error && <p className="project-check-error" role="alert">{error}</p>}
      {message && <p className="project-check-status" role="status" aria-live="polite">{message}</p>}

      {results !== null && (
        <div className="project-check-results" aria-label="Project check results">
          <div className="project-check-results-heading">
            <div><h3>{results.length ? "Patterns to review" : "No matching patterns found"}</h3><p>{sampleMode ? "TinyCart practice source" : `${filesChecked} selected ${filesChecked === 1 ? "file" : "files"}`}</p></div>
            <span>{results.length} {results.length === 1 ? "review prompt" : "review prompts"}</span>
          </div>
          {results.length ? (
            <div className="project-check-findings">
              {results.map((result) => {
                const rule = PROJECT_CHECK_RULES.find((item) => item.id === result.rule);
                return (
                  <article className="project-check-finding" key={result.id}>
                    <div className="project-check-finding-top"><span className="project-check-rule">{result.rule}</span><span className="project-check-review">Review this pattern</span></div>
                    <h4>{result.title}</h4>
                    <p>{result.reason}</p>
                    <p className="project-check-location"><FileCode2 size={14} aria-hidden="true" /> <code>{result.file}</code><span>Line {result.line}</span></p>
                    <div className="project-check-next"><b>What to check next</b><p>{result.nextStep}</p></div>
                    <p className="project-check-limit"><b>What this check cannot tell:</b> {result.limit}</p>
                    {rule && <a className="project-check-reference" href={rule.sourceHref} target="_blank" rel="noreferrer">Read {rule.sourceLabel}</a>}
                  </article>
                );
              })}
            </div>
          ) : (
            <p className="project-check-empty">These focused checks did not find a matching pattern in the selected files. That does not mean the project is secure; the checks cover only a small set of issues.</p>
          )}
          {sampleMode && <p className="project-check-sample-note">All results above come from authored sample code. They are not findings about a connected website.</p>}
        </div>
      )}
    </section>
  );
}
