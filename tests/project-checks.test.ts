import test from "node:test";
import assert from "node:assert/strict";
import {
  PROJECT_CHECK_EXTENSIONS,
  PROJECT_CHECK_LIMITS,
  PROJECT_CHECK_RULES,
  scanProjectFiles,
  validateProjectSelection,
  type ProjectCheckInput,
} from "../src/features/demo/project-checks.ts";

const byRule = (files: ProjectCheckInput[], rule: string) =>
  scanProjectFiles(files).filter((finding) => finding.rule === rule);

test("the rule catalog has a source and a stated limit for every stable rule", () => {
  assert.deepEqual(PROJECT_CHECK_RULES.map((rule) => rule.id), ["VY-WEB-001", "VY-WEB-002", "VY-WEB-003", "VY-WEB-004", "VY-WEB-005", "VY-WEB-006", "VY-WEB-007"]);
  for (const rule of PROJECT_CHECK_RULES) {
    assert.match(rule.sourceHref, /^https:\/\//);
    assert.ok(rule.sourceLabel.length > 5);
    assert.ok(rule.limitation.length > 30);
  }
});

test("browser-exposed secret-like Vite names produce minimized evidence", () => {
  const files = [{
    name: "src/client/payments.ts",
    content: [
      "// VITE_DATABASE_PASSWORD is only a comment and must not match",
      'const payment = import.meta.env.VITE_PAYMENT_API_KEY; const payload = "test-secret-value-42";',
    ].join("\n"),
  }];
  const results = byRule(files, "VY-WEB-001");
  assert.equal(results.length, 1);
  assert.equal(results[0].file, "payments.ts");
  assert.equal(results[0].line, 2);
  assert.match(results[0].reason, /VITE_PAYMENT_API_KEY/);
  assert.doesNotMatch(JSON.stringify(results), /test-secret-value-42|const payment|payload/);
});

test("public Vite settings and a non-Vite lowercase prefix do not produce a secret prompt", () => {
  const files = [{
    name: "config.ts",
    content: [
      "const publicId = import.meta.env.VITE_PUBLIC_ANALYTICS_ID;",
      "const apiUrl = import.meta.env.VITE_API_URL;",
      "const wrongCase = import.meta.env.vite_PRIVATE_TOKEN;",
    ].join("\n"),
  }];
  assert.equal(byRule(files, "VY-WEB-001").length, 0);
});

test("URL data next to an HTML sink is a review prompt, but text rendering and comment examples are ignored", () => {
  const files = [{
    name: "profile.js",
    content: [
      "// profile.innerHTML = location.search; sample only",
      'profile.innerHTML = new URLSearchParams(location.search).get("name");',
      'profile.textContent = new URLSearchParams(location.search).get("name");',
    ].join("\n"),
  }];
  const results = byRule(files, "VY-WEB-002");
  assert.equal(results.length, 1);
  assert.equal(results[0].line, 2);
});

test("URL to HTML evidence never returns the source line or its payload", () => {
  const payload = "synthetic-untrusted-payload-42";
  const files = [{
    name: "profile.js",
    content: [`profile.innerHTML = location.hash; // ${payload}`].join("\n"),
  }];
  const results = byRule(files, "VY-WEB-002");
  assert.equal(results.length, 1);
  assert.doesNotMatch(JSON.stringify(results), new RegExp(payload));
});

test("request-ID database lookups prompt review while same-line ownership checks do not", () => {
  const files = [{
    name: "orders.ts",
    content: [
      "// Authorization is enforced by middleware in the real route.",
      "const order = await Order.findById(req.params.id);",
      "const ownOrder = await Order.findById(req.params.id, { ownerId: req.user.id });",
    ].join("\n"),
  }];
  const results = byRule(files, "VY-WEB-003");
  assert.equal(results.length, 1);
  assert.equal(results[0].line, 2);
  assert.match(results[0].limit, /Authorization may be checked elsewhere/);
});

test("file selection applies the stated type, count, per-file and total size bounds", () => {
  const byteLimit = PROJECT_CHECK_LIMITS.fileBytes;
  const accepted = validateProjectSelection([
    { name: "app.ts", size: byteLimit },
    { name: "readme.md", size: 5_000_000 },
  ]);
  assert.equal(accepted.valid, true);
  if (accepted.valid) {
    assert.equal(accepted.supported.length, 1);
    assert.equal(accepted.skipped, 1);
  }

  assert.deepEqual(validateProjectSelection([{ name: "app.ts", size: byteLimit + 1 }]), {
    valid: false, reason: "file-too-large", fileName: "app.ts",
  });
  assert.deepEqual(validateProjectSelection([{ name: "app.md", size: 12 }]), {
    valid: false, reason: "none-supported",
  });
  assert.equal(validateProjectSelection(Array.from({ length: PROJECT_CHECK_LIMITS.files }, (_, index) => ({ name: `${index}.js`, size: 1 })).concat({ name: "extra.js", size: 1 })).valid, false);
  assert.equal(validateProjectSelection(Array.from({ length: 8 }, (_, index) => ({ name: `${index}.ts`, size: byteLimit }))).valid, true);
  assert.deepEqual(validateProjectSelection(Array.from({ length: 9 }, (_, index) => ({ name: `${index}.ts`, size: byteLimit }))), { valid: false, reason: "total-too-large" });
});

test("supported source types remain an explicit allowlist", () => {
  assert.deepEqual([...PROJECT_CHECK_EXTENSIONS], [".js", ".jsx", ".ts", ".tsx", ".html", ".vue", ".svelte", ".php", ".json"]);
  for (const unsupported of [".env", ".zip", ".lock", ".exe"]) {
    assert.equal(validateProjectSelection([{ name: `input${unsupported}`, size: 10 }]).valid, false);
  }
});

test("package manifests flag only broad dependency sources and install hooks without exposing commands", () => {
  const command = "echo synthetic-install-command-731";
  const findings = scanProjectFiles([{
    name: "project/package.json",
    content: JSON.stringify({
      dependencies: { flexible: "*", stable: "^2.4.0", remote: "https://example.invalid/pkg.tgz" },
      scripts: { postinstall: command, build: "vite build" },
    }),
  }]);
  assert.deepEqual(findings.map((finding) => finding.rule), ["VY-WEB-004", "VY-WEB-005"]);
  assert.doesNotMatch(JSON.stringify(findings), /synthetic-install-command-731|example\.invalid|vite build/);
  assert.equal(findings[1].reason.includes("may run during installation"), true);
});

test("ordinary version ranges and manifests without install hooks do not prompt", () => {
  const findings = scanProjectFiles([{
    name: "package.json",
    content: JSON.stringify({ dependencies: { react: "^19.0.0" }, scripts: { build: "vite build" } }),
  }]);
  assert.equal(findings.length, 0);
});

test("Vite config prompts on explicit public source maps and all-interface host only", () => {
  const findings = scanProjectFiles([
    { name: "vite.config.ts", content: "export default defineConfig({ build: { sourcemap: true } });" },
    { name: "vite.config.js", content: "export default defineConfig({ server: { host: '0.0.0.0' } });" },
    { name: "vite.config.mts", content: "export default defineConfig({ build: { sourcemap: false }, server: { host: 'localhost' } });" },
  ]);
  assert.deepEqual(findings.map((finding) => finding.rule), ["VY-WEB-006", "VY-WEB-007"]);
});

test("invalid package JSON produces no manifest prompts and does not stop source checks", () => {
  const findings = scanProjectFiles([{
    name: "package.json",
    content: "not json\nconst key = import.meta.env.VITE_PRIVATE_TOKEN;",
  }]);
  assert.deepEqual(findings.map((finding) => finding.rule), ["VY-WEB-001"]);
});

test("authored TinyCart sample yields one review prompt per rule", async () => {
  const { TINYCART_SAMPLE_FILES } = await import("../src/features/demo/project-checks.ts");
  assert.deepEqual([...new Set(scanProjectFiles(TINYCART_SAMPLE_FILES).map((finding) => finding.rule))], [
    "VY-WEB-001", "VY-WEB-002", "VY-WEB-003",
  ]);
});
