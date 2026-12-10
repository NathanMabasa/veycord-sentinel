export const PROJECT_CHECK_LIMITS = {
  files: 25,
  fileBytes: 256 * 1024,
  totalBytes: 2 * 1024 * 1024,
} as const;

export const PROJECT_CHECK_EXTENSIONS = [
  ".js", ".jsx", ".ts", ".tsx", ".html", ".vue", ".svelte", ".php", ".json",
] as const;

export const PROJECT_CHECK_RULES = [
  {
    id: "VY-WEB-001",
    title: "A server-only-looking setting may be sent to the browser",
    basis: "Vite documents that variables beginning with VITE_ are exposed in client-side source after bundling.",
    sourceLabel: "Vite environment variables",
    sourceHref: "https://vite.dev/guide/env-and-mode",
    limitation: "This check reads a variable name only; it never shows or evaluates its value. Some keys are intentionally public, so confirm what this value allows.",
  },
  {
    id: "VY-WEB-002",
    title: "URL input may be inserted as HTML",
    basis: "OWASP recommends safe DOM construction and careful handling of untrusted input at HTML sinks.",
    sourceLabel: "OWASP DOM-based XSS prevention",
    sourceHref: "https://cheatsheetseries.owasp.org/cheatsheets/DOM_based_XSS_Prevention_Cheat_Sheet.html",
    limitation: "This is a same-line pattern check. It does not follow data across functions or prove that the rendered value is unsafe.",
  },
  {
    id: "VY-WEB-003",
    title: "Check that this record belongs to the signed-in user",
    basis: "OWASP access-control guidance emphasizes checking authorization for each protected operation and object.",
    sourceLabel: "OWASP authorization guidance",
    sourceHref: "https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html",
    limitation: "Authorization may be checked elsewhere. This pattern is only a prompt to review access control, not proof that a user can see another user's data.",
  },
  {
    id: "VY-WEB-004",
    title: "A package version may not be pinned to a predictable release",
    basis: "Package manifests with wildcard or remote references can resolve to changing code; lockfiles and trusted registries help make installs repeatable.",
    sourceLabel: "npm package.json dependencies",
    sourceHref: "https://docs.npmjs.com/cli/v11/configuring-npm/package-json#dependencies",
    limitation: "This flags only wildcard, latest-tag, and direct remote dependency declarations. It does not check package vulnerabilities, lockfile integrity, package ownership, or whether a version range is appropriate.",
  },
  {
    id: "VY-WEB-005",
    title: "Review scripts that run during package installation",
    basis: "Package lifecycle scripts can run commands during installation, so their contents and origin should be understood before installing dependencies.",
    sourceLabel: "npm lifecycle scripts",
    sourceHref: "https://docs.npmjs.com/cli/v11/using-npm/scripts#life-cycle-scripts",
    limitation: "This only notes the presence of selected lifecycle script names. It does not read, display, or evaluate their commands and does not imply they are unsafe.",
  },
  {
    id: "VY-WEB-006",
    title: "Review whether production source maps should be public",
    basis: "Source maps can expose source code and build details when published with a site.",
    sourceLabel: "Vite build options",
    sourceHref: "https://vite.dev/config/build-options#build-sourcemap",
    limitation: "This recognizes only a literal same-line Vite sourcemap: true setting. It does not inspect build output or deployment access controls.",
  },
  {
    id: "VY-WEB-007",
    title: "The development server may listen on every network interface",
    basis: "A development server bound to 0.0.0.0 or true can be reachable from other devices on the network, depending on firewall and environment settings.",
    sourceLabel: "Vite server host option",
    sourceHref: "https://vite.dev/config/server-options#server-host",
    limitation: "This recognizes a literal host setting in a same-line server object. It does not test network reachability or identify firewall protections.",
  },
] as const;

export type ProjectCheckInput = { name: string; content: string };
export type ProjectCheckResult = {
  id: string;
  rule: string;
  title: string;
  file: string;
  line: number;
  reason: string;
  nextStep: string;
  limit: string;
};

export type ProjectFileDescriptor = { name: string; size: number };
export type ProjectSelectionValidation<T extends ProjectFileDescriptor> =
  | { valid: true; supported: T[]; skipped: number }
  | { valid: false; reason: "too-many" | "none-supported" | "file-too-large" | "total-too-large"; fileName?: string };

const extensionOf = (name: string) => name.slice(name.lastIndexOf(".")).toLowerCase();

export function validateProjectSelection<T extends ProjectFileDescriptor>(files: T[]): ProjectSelectionValidation<T> {
  if (files.length > PROJECT_CHECK_LIMITS.files) return { valid: false, reason: "too-many" };
  const supported = files.filter((file) => PROJECT_CHECK_EXTENSIONS.includes(extensionOf(file.name) as (typeof PROJECT_CHECK_EXTENSIONS)[number]));
  if (supported.length === 0) return { valid: false, reason: "none-supported" };
  const oversized = supported.find((file) => file.size > PROJECT_CHECK_LIMITS.fileBytes);
  if (oversized) return { valid: false, reason: "file-too-large", fileName: safeFileName(oversized.name) };
  const totalBytes = supported.reduce((total, file) => total + file.size, 0);
  if (totalBytes > PROJECT_CHECK_LIMITS.totalBytes) return { valid: false, reason: "total-too-large" };
  return { valid: true, supported, skipped: files.length - supported.length };
}

const safeFileName = (name: string) =>
  (name.split(/[\\/]/).pop() || "source file")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .slice(0, 120);

/**
 * Small, transparent source-pattern checks. This is not a parser or a full
 * security scanner. It deliberately returns no source lines or matched values.
 */
export function scanProjectFiles(files: ProjectCheckInput[]): ProjectCheckResult[] {
  const results: ProjectCheckResult[] = [];

  for (const file of files) {
    const name = safeFileName(file.name);
    const lines = file.content.split(/\r?\n/);

    if (name.toLowerCase() === "package.json") {
      try {
        const manifest: unknown = JSON.parse(file.content);
        if (manifest && typeof manifest === "object" && !Array.isArray(manifest)) {
          const data = manifest as Record<string, unknown>;
          const dependencies = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]
            .flatMap((section) => {
              const values = data[section];
              return values && typeof values === "object" && !Array.isArray(values)
                ? Object.values(values as Record<string, unknown>)
                : [];
            });
          if (dependencies.some((version) => typeof version === "string" && /^(?:\*|latest|https?:|git\+|github:|file:)/i.test(version.trim()))) {
            results.push({
              id: `dependency-source:${name}`,
              rule: PROJECT_CHECK_RULES[3].id,
              title: PROJECT_CHECK_RULES[3].title,
              file: name,
              line: 1,
              reason: "This package manifest contains a dependency declared with a wildcard, latest tag, or direct source reference.",
              nextStep: "Review the dependency source and use a trusted registry plus a committed lockfile when you need repeatable installs.",
              limit: PROJECT_CHECK_RULES[3].limitation,
            });
          }

          const scripts = data.scripts;
          const lifecycleNames = ["preinstall", "install", "postinstall"];
          if (scripts && typeof scripts === "object" && !Array.isArray(scripts) && lifecycleNames.some((key) => Object.hasOwn(scripts, key))) {
            results.push({
              id: `install-script:${name}`,
              rule: PROJECT_CHECK_RULES[4].id,
              title: PROJECT_CHECK_RULES[4].title,
              file: name,
              line: 1,
              reason: "This package manifest defines an install-time lifecycle script that package tools may run during installation.",
              nextStep: "Read the script and every command it calls before installing dependencies, especially when adding a new package.",
              limit: PROJECT_CHECK_RULES[4].limitation,
            });
          }
        }
      } catch {
        // Invalid JSON is not interpreted; the source pattern checks remain available.
      }
    }

    lines.forEach((line, index) => {
      const trimmed = line.trimStart();
      if (/^(?:\/\/|\/\*|\*|<!--|#)/.test(trimmed)) return;
      const lineNumber = index + 1;
      const publicVariables = line.matchAll(/import\.meta\.env\.(VITE_[A-Za-z0-9_]+)/g);

      for (const match of publicVariables) {
        const variableName = match[1].toUpperCase();
        if (!/(?:SECRET|TOKEN|PRIVATE_KEY|PASSWORD|API_KEY)$/.test(variableName)) continue;
        results.push({
          id: `public-env:${name}:${lineNumber}:${variableName}`,
          rule: PROJECT_CHECK_RULES[0].id,
          title: PROJECT_CHECK_RULES[0].title,
          file: name,
          line: lineNumber,
          reason: `${variableName} uses Vite's browser-exposed VITE_ prefix. The value may be included in the built site.`,
          nextStep: "If this is a private key or password, move it to a server-only environment variable and replace any value that was exposed.",
          limit: PROJECT_CHECK_RULES[0].limitation,
        });
      }

      const htmlSink = /(?:\.innerHTML\s*=|dangerouslySetInnerHTML\s*=)/i.test(line);
      const urlInput = /(?:\blocation\.(?:search|hash|href)\b|\bURLSearchParams\b|\bsearchParams\b)/i.test(line);
      if (htmlSink && urlInput) {
        results.push({
          id: `url-html:${name}:${lineNumber}`,
          rule: PROJECT_CHECK_RULES[1].id,
          title: PROJECT_CHECK_RULES[1].title,
          file: name,
          line: lineNumber,
          reason: "This line appears to read a value from the URL and place content into an HTML-rendering property.",
          nextStep: "Trace where the value comes from. Prefer text rendering for plain text, or use a maintained sanitizer when HTML is required.",
          limit: PROJECT_CHECK_RULES[1].limitation,
        });
      }

      const idLookup = /\b(?:findById|findOne|findUnique)\s*\(\s*(?:req|request)\.(?:params|query)\.[\w$]+/i.test(line);
      const ownershipOnLine = /\b(?:user|owner|tenant|account|organization)(?:Id|_id)?\b/i.test(line);
      if (idLookup && !ownershipOnLine) {
        results.push({
          id: `record-access:${name}:${lineNumber}`,
          rule: PROJECT_CHECK_RULES[2].id,
          title: PROJECT_CHECK_RULES[2].title,
          file: name,
          line: lineNumber,
          reason: "A database lookup appears to use an ID from the request, with no ownership check visible on this line.",
          nextStep: "Review this route and its middleware. Confirm the server checks that the signed-in user can access this exact record on every request.",
          limit: PROJECT_CHECK_RULES[2].limitation,
        });
      }

      if (/\bvite\.config\.[cm]?[jt]s$/i.test(name) && /\bsourcemap\s*:\s*true\b/i.test(line)) {
        results.push({
          id: `vite-sourcemap:${name}:${lineNumber}`,
          rule: PROJECT_CHECK_RULES[5].id,
          title: PROJECT_CHECK_RULES[5].title,
          file: name,
          line: lineNumber,
          reason: "This Vite configuration line appears to enable source maps for production builds.",
          nextStep: "Decide whether users need published source maps. If they are only for error reporting, consider uploading them privately and excluding them from the public site.",
          limit: PROJECT_CHECK_RULES[5].limitation,
        });
      }

      if (/\bvite\.config\.[cm]?[jt]s$/i.test(name) && /\bserver\s*:\s*\{[^}]*\bhost\s*:\s*(?:true|["']0\.0\.0\.0["'])/i.test(line)) {
        results.push({
          id: `vite-host:${name}:${lineNumber}`,
          rule: PROJECT_CHECK_RULES[6].id,
          title: PROJECT_CHECK_RULES[6].title,
          file: name,
          line: lineNumber,
          reason: "This Vite configuration line appears to bind the development server to all network interfaces.",
          nextStep: "Use the default local-only host unless other devices need access, and check the network and firewall before exposing a development server.",
          limit: PROJECT_CHECK_RULES[6].limitation,
        });
      }
    });
  }

  return results;
}

export const TINYCART_SAMPLE_FILES: ProjectCheckInput[] = [
  {
    name: "src/client/payment.ts",
    content: [
      "// Synthetic example: a private payment key must stay on the server.",
      "export const paymentKey = import.meta.env.VITE_PAYMENT_SECRET;",
    ].join("\n"),
  },
  {
    name: "src/client/profile.ts",
    content: [
      "// Synthetic example: URL text should not be treated as trusted HTML.",
      'profile.innerHTML = new URLSearchParams(window.location.search).get("name") ?? "";',
    ].join("\n"),
  },
  {
    name: "src/server/orders.ts",
    content: [
      "// Synthetic example: review record ownership in the complete route.",
      "const order = await Order.findById(req.params.id);",
    ].join("\n"),
  },
];
