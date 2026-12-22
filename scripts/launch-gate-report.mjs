import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { prepareComposeEnvFiles } from "./lib/temporary-compose-env.mjs";
import { npmInvocation } from "./lib/npm-invocation.mjs";
import { validateRollout } from "./lib/rollout-evidence.mjs";
import { validatePublicQuality } from "./lib/launch-quality.mjs";

const usage = "Usage: node scripts/launch-gate-report.mjs [--scope=status|repository|all] [--evidence=path]";
const cliArgs = process.argv.slice(2);
if (cliArgs.length === 1 && ["--help", "-h"].includes(cliArgs[0])) {
  console.log(usage);
  process.exit(0);
}
// Validate options before opening project files or starting a release check.
const options = new Map();
for (const arg of cliArgs) {
  const match = /^(--scope|--evidence)=(.+)$/.exec(arg);
  if (!match || options.has(match[1])) {
    console.error(usage);
    process.exit(2);
  }
  const [, name, value] = match;
  options.set(name, value);
}
const requestedScope = options.get("--scope") ?? "all";
const validScopes = new Set(["status", "repository", "all"]);
if (!validScopes.has(requestedScope)) {
  console.error(usage);
  process.exit(2);
}

const root = process.cwd();
const configPath = path.join(root, "deploy", "launch-gates.json");
const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
const requestedEvidencePath = options.get("--evidence");
const evidencePath = path.resolve(root, requestedEvidencePath || path.join("runtime", "launch-evidence", "approved-evidence.json"));
const evidenceRoot = path.join(root, "runtime", "launch-evidence");

const childProcessEnv = (overrides = {}) => {
  const env = { ...process.env, ...overrides, CI: "1", NO_COLOR: "1" };
  const pathKey = Object.keys(env).find((key) => key.toLowerCase() === "path") || "PATH";
  const currentPath = env[pathKey] || "";
  env[pathKey] = `${path.dirname(process.execPath)}${path.delimiter}${currentPath}`;
  env.NPM_CONFIG_CACHE ||= path.join(root, "runtime", ".npm-cache");
  return env;
};

const commandFor = (runner, args) => {
  if (runner === "npm") return npmInvocation(args);
  if (runner === "python") {
    return {
      command: process.env.DRAPIXAI_PYTHON || (process.platform === "win32" ? "python.exe" : "python3"),
      args
    };
  }
  return {
    command: process.platform === "win32" && runner === "node" ? process.execPath : runner,
    args
  };
};

const redact = (value) => value
  .replace(/([A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|KEY)[A-Z0-9_]*\s*[=:]\s*)[^\s,;]+/gi, "$1[REDACTED]")
  .replace(/(postgres(?:ql)?|redis|https?):\/\/[^\s/@:]+:[^\s/@]+@/gi, "$1://[REDACTED]@")
  .replace(/\b(?:dpx|dpxsf|dpxst)_[A-Za-z0-9_-]+\b/g, "[REDACTED_KEY]")
  .replace(/Bearer\s+[A-Za-z0-9._~-]+/gi, "Bearer [REDACTED]");

const tail = (value, lineCount = 12) => redact(value || "")
  .split(/\r?\n/)
  .filter(Boolean)
  .slice(-lineCount)
  .join("\n");

const isStrictDescendant = (parent, candidate) => {
  const relative = path.relative(parent, candidate);
  return relative.length > 0 && !relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative);
};

const validateEvidenceArtifact = (reference, expectedSha256, passGate, commit) => {
  if (typeof reference !== "string" || !reference.trim()) {
    return { error: "evidence artifact path is missing" };
  }
  if (typeof expectedSha256 !== "string" || !/^[a-f0-9]{64}$/i.test(expectedSha256.trim())) {
    return { error: "evidence artifact sha256 is missing or invalid" };
  }
  if (!fs.existsSync(evidenceRoot)) {
    return { error: "launch evidence directory does not exist" };
  }

  const candidate = path.resolve(root, reference);
  if (!fs.existsSync(candidate)) {
    return { error: "evidence artifact does not exist" };
  }

  const rootRealPath = fs.realpathSync(evidenceRoot);
  const artifactRealPath = fs.realpathSync(candidate);
  if (!isStrictDescendant(rootRealPath, artifactRealPath)) {
    return { error: "evidence artifact must remain under runtime/launch-evidence" };
  }
  if (!fs.statSync(artifactRealPath).isFile()) {
    return { error: "evidence artifact must be a file" };
  }

  const bytes = fs.readFileSync(artifactRealPath);
  const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  if (sha256 !== expectedSha256.trim().toLowerCase()) {
    return { error: "evidence artifact sha256 does not match" };
  }
  try {
    validateRollout(passGate, bytes, commit);
  } catch {
    if (passGate === "audit-chain-staging") return { error: "original or isolated audit and MFA continuity is unverified" };
    return { error: "required rollout measurements are missing or below threshold" };
  }
  if (passGate === "quality-matrix") {
    try {
      validatePublicQuality(root, bytes, commit);
    } catch {
      return { error: "public scope or fine-tuned quality evidence is incomplete" };
    }
  }
  return { evidence: path.relative(root, artifactRealPath), sha256 };
};

function applyRecordedEvidence(gates, suppliedEvidence, commit) {
  if (suppliedEvidence.releaseCommit !== commit) {
    console.log(`PENDING supplied evidence targets ${suppliedEvidence.releaseCommit || "no commit"}, not ${commit}`);
    return;
  }

  for (const gate of gates) {
    // Only the current checkout can satisfy the clean-commit gate.
    if (gate.id === "clean-release-commit") continue;
    const record = suppliedEvidence.gates?.[gate.id];
    if (!record || !["PASS", "FAIL"].includes(record.status)) continue;

    const verifiedAtMs = Date.parse(record.verifiedAt);
    const hasReviewer = typeof record.verifiedBy === "string" && record.verifiedBy.trim().length > 0;
    const latestAllowedTime = Date.now() + 5 * 60 * 1000;
    const validReviewTime = !Number.isNaN(verifiedAtMs) && verifiedAtMs <= latestAllowedTime;
    const artifact = validateEvidenceArtifact(record.evidence, record.sha256,
      record.status === "PASS" ? gate.id : null, commit);
    if (!hasReviewer || !validReviewTime || artifact.error) {
      console.log(`PENDING ${gate.id} has incomplete evidence metadata${artifact.error ? `: ${artifact.error}` : ""}`);
      continue;
    }
    Object.assign(gate, {
      status: record.status,
      evidence: artifact.evidence,
      sha256: artifact.sha256,
      verifiedAt: new Date(verifiedAtMs).toISOString(),
      verifiedBy: record.verifiedBy.trim()
    });
  }
}

const productionEnvTemplates = [
  ["deploy/env/api.production.example", "deploy/env/api.production.env"],
  ["deploy/env/web.production.example", "deploy/env/web.production.env"],
  ["deploy/env/ai.production.example", "deploy/env/ai.production.env"]
];

const runRepositoryGate = (gate) => {
  const startedAt = new Date();
  const started = Date.now();
  const invocation = commandFor(gate.runner, gate.args);
  let temporaryEnvFiles = [];
  let result;
  try {
    temporaryEnvFiles = prepareComposeEnvFiles(root, gate, productionEnvTemplates);
    result = spawnSync(invocation.command, invocation.args, {
      cwd: root,
      encoding: "utf8",
      env: childProcessEnv(gate.env || {}),
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true
    });
  } catch (error) {
    result = { status: null, error };
  } finally {
    for (const temporaryEnvFile of temporaryEnvFiles) {
      fs.rmSync(temporaryEnvFile, { force: true });
    }
  }
  const durationMs = Date.now() - started;
  const passed = result.status === 0 && !result.error;
  const failure = passed ? null : tail(`${result.error?.message ?? ""}\n${result.stderr ?? ""}\n${result.stdout ?? ""}`);

  console.log(`${passed ? "PASS" : "FAIL"} ${gate.id} (${(durationMs / 1000).toFixed(1)}s)`);
  if (failure) console.log(failure);

  return {
    id: gate.id,
    label: gate.label,
    status: passed ? "PASS" : "FAIL",
    startedAt: startedAt.toISOString(),
    durationMs,
    exitCode: result.status,
    failure
  };
};

const readOnly = requestedScope === "status";
const git = (args) => spawnSync("git", ["--no-optional-locks", ...args], { cwd: root, encoding: "utf8", windowsHide: true });
const head = git(["rev-parse", "HEAD"]);
const status = git(["status", "--porcelain"]);
const commit = head.status === 0 ? head.stdout.trim() : "unknown";
const dirtyEntries = status.status === 0 ? status.stdout.split(/\r?\n/).filter(Boolean).length : null;
const runId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${crypto.randomBytes(3).toString("hex")}`;

console.log(`DrapixAI launch gates: ${requestedScope}`);
console.log(`Commit: ${commit}${dirtyEntries ? ` (${dirtyEntries} uncommitted entries)` : ""}`);

const repository = readOnly ? [] : config.repository.map(runRepositoryGate);
const releaseEvidence = requestedScope !== "repository"
  ? config.releaseEvidence.map((gate) => ({ ...gate, status: "PENDING" }))
  : [];

let suppliedEvidence = null;
if (requestedScope !== "repository" && fs.existsSync(evidencePath)) {
  suppliedEvidence = JSON.parse(fs.readFileSync(evidencePath, "utf8"));
  if (suppliedEvidence.schemaVersion !== 1) {
    throw new Error(`Unsupported launch evidence schema in ${path.relative(root, evidencePath)}`);
  }
  applyRecordedEvidence(releaseEvidence, suppliedEvidence, commit);
}

if (requestedScope !== "repository") {
  const cleanGate = releaseEvidence.find((gate) => gate.id === "clean-release-commit");
  if (cleanGate && dirtyEntries === 0 && commit !== "unknown") {
    cleanGate.status = "PASS";
    cleanGate.evidence = commit;
  }
}

const counts = [...repository, ...releaseEvidence].reduce((summary, gate) => {
  summary[gate.status] = (summary[gate.status] ?? 0) + 1;
  return summary;
}, { PASS: 0, FAIL: 0, PENDING: 0 });
if (readOnly) {
  // Never write a report or claim repository verification from recorded approvals.
  console.log(`Repository checks skipped: ${config.repository.length}. Public launch NOT EVALUATED.`);
  if (dirtyEntries !== 0) console.log("Working tree differs or could not be verified. Recorded evidence applies to committed files only.");
  for (const gate of releaseEvidence) console.log(`${gate.status} ${gate.id}`);
  console.log(`Release evidence: PASS=${counts.PASS} FAIL=${counts.FAIL} PENDING=${counts.PENDING}`);
  process.exit(0);
}
const repositoryGatesPassed = repository.every((gate) => gate.status === "PASS");
const readyForPublicLaunch = requestedScope === "all"
  ? counts.FAIL === 0 && counts.PENDING === 0
  : null;
const report = {
  schemaVersion: 1,
  runId,
  generatedAt: new Date().toISOString(),
  scope: requestedScope,
  commit,
  dirtyEntries,
  evidenceSource: requestedScope === "all" && suppliedEvidence ? path.relative(root, evidencePath) : null,
  repositoryGatesPassed,
  readyForPublicLaunch,
  counts,
  repository,
  releaseEvidence
};

fs.mkdirSync(evidenceRoot, { recursive: true });
const jsonPath = path.join(evidenceRoot, `${runId}.json`);
const markdownPath = path.join(evidenceRoot, `${runId}.md`);
fs.writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");

const rows = [...repository, ...releaseEvidence]
  .map((gate) => `| ${gate.status} | ${gate.id} | ${gate.label} | ${gate.durationMs == null ? "-" : `${(gate.durationMs / 1000).toFixed(1)}s`} |`)
  .join("\n");
const publicDecision = readyForPublicLaunch == null ? "NOT EVALUATED (run the complete report)" : readyForPublicLaunch ? "YES" : "NO";
const markdown = `# DrapixAI Launch Gate Report

- Run: \`${runId}\`
- Commit: \`${commit}\`
- Uncommitted entries: ${dirtyEntries ?? "unknown"}
- Repository gates passed: **${repositoryGatesPassed ? "YES" : "NO"}**
- Public launch ready: **${publicDecision}**
- PASS: ${counts.PASS}; FAIL: ${counts.FAIL}; PENDING: ${counts.PENDING}

| Status | Gate | Requirement | Duration |
| --- | --- | --- | --- |
${rows}
`;
fs.writeFileSync(markdownPath, markdown, "utf8");

console.log(`Evidence: ${path.relative(root, markdownPath)}`);
console.log(`Summary: PASS=${counts.PASS} FAIL=${counts.FAIL} PENDING=${counts.PENDING}`);
console.log(`Repository gates passed: ${repositoryGatesPassed ? "YES" : "NO"}`);
console.log(`Public launch ready: ${publicDecision}`);

if (counts.FAIL > 0) process.exitCode = 1;
else if (requestedScope === "all" && counts.PENDING > 0) process.exitCode = 3;
