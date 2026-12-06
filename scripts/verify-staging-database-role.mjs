import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const root = process.cwd();
const runId = `database-role-${crypto.randomBytes(6).toString("hex")}`;
const evidenceDir = path.join(root, "runtime", "launch-evidence", runId);
fs.mkdirSync(evidenceDir, { recursive: true });
const password = crypto.randomBytes(48).toString("base64url");
const adminPassword = crypto.randomBytes(48).toString("base64url");
const secretPath = path.join(evidenceDir, "api_database_password");
fs.writeFileSync(secretPath, password, { mode: 0o600 });
const name = `drapixai-p0-${runId}`;
const checks = [];
const redact = (text) => String(text || "").replaceAll(password, "[REDACTED]").replaceAll(adminPassword, "[REDACTED]");
const docker = (args, options = {}) => {
  const result = spawnSync("docker", args, {
    encoding: "utf8", windowsHide: true, timeout: 120000,
    maxBuffer: 8 * 1024 * 1024,
    ...options,
  });
  const output = redact(`${result.stdout || ""}\n${result.stderr || ""}`).trim();
  if (result.status !== 0 || result.error) throw new Error(output || String(result.error || "DOCKER_COMMAND_FAILED"));
  return output;
};
const sql = (input) => docker([
  "exec", "-i", name, "psql", "-X", "-q", "-U", "drapixai_staging",
  "-d", "drapixai_staging", "-v", "ON_ERROR_STOP=1",
], { input });
const inputs = [
  "deploy/staging/provision-database-role.sh",
  "deploy/staging/verify-database-role.sql",
  ...fs.readdirSync(path.join(root, "apps/api/prisma/migrations"))
    .filter((item) => fs.statSync(path.join(root, "apps/api/prisma/migrations", item)).isDirectory())
    .sort().map((item) => `apps/api/prisma/migrations/${item}/migration.sql`),
];
let created = false;
let failure = null;
try {
  docker([
    "run", "-d", "--name", name, "--label", "drapixai.purpose=disposable-certification",
    "-e", "POSTGRES_PASSWORD", "-e", "POSTGRES_USER=drapixai_staging", "-e", "POSTGRES_DB=drapixai_staging",
    "-e", "POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256 --auth-local=trust",
    "--mount", `type=bind,src=${secretPath},dst=/run/secrets/api_database_password,readonly`,
    "--mount", `type=bind,src=${path.join(root, inputs[0])},dst=/opt/drapixai/provision-database-role.sh,readonly`,
    "--mount", `type=bind,src=${path.join(root, inputs[1])},dst=/opt/drapixai/verify-database-role.sql,readonly`,
    "postgres:14",
  ], { env: { ...process.env, POSTGRES_PASSWORD: adminPassword } });
  created = true;
  let ready = false;
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      // The entrypoint's temporary Unix-socket server accepts pg_isready even
      // before POSTGRES_DB exists. Require the final TCP server and real login.
      const database = docker([
        "exec", "-e", "PGPASSWORD", name, "psql", "-X", "-t", "-A", "-h", "127.0.0.1",
        "-U", "drapixai_staging", "-d", "drapixai_staging", "-c", "SELECT current_database();",
      ], { env: { ...process.env, PGPASSWORD: adminPassword } });
      assert.equal(database, "drapixai_staging");
      ready = true;
      break;
    } catch { await delay(1000); }
  }
  assert.ok(ready, "Disposable database must become ready");
  const provision = () => docker(["exec", name, "bash", "/opt/drapixai/provision-database-role.sh"]);
  assert.throws(provision, /Apply all release migrations/);
  checks.push("provisioning refuses an unmigrated database");
  const legacyEmails = ["legacy-one@customer-id.invalid", "legacy-two@customer-id.invalid"];
  for (const input of inputs.slice(2)) {
    if (input.endsWith("/20261124100000_merchant_customer_id/migration.sql")) {
      sql(`INSERT INTO "User" (email, "passwordHash") VALUES
        ('${legacyEmails[0]}', 'fixture'), ('${legacyEmails[1]}', 'fixture');`);
    }
    sql(fs.readFileSync(path.join(root, input), "utf8"));
  }
  sql('CREATE TABLE public._prisma_migrations (id text PRIMARY KEY);');
  provision();
  provision();
  checks.push("all release SQL migrations apply and provisioning is repeatable");
  const loginArgs = [
    "exec", "-e", "PGPASSWORD", name, "psql", "-X", "-t", "-A", "-h", "127.0.0.1",
    "-U", "drapixai_staging_api", "-d", "drapixai_staging", "-c", "SELECT current_user;",
  ];
  assert.throws(() => docker(loginArgs, { env: { ...process.env, PGPASSWORD: adminPassword } }), /password authentication failed/);
  const login = docker(loginArgs, { env: { ...process.env, PGPASSWORD: password } });
  assert.equal(login, "drapixai_staging_api");
  checks.push("separate runtime login authenticates and rejects the bootstrap password");
  const asApi = (statement) => sql(`SET ROLE drapixai_staging_api; ${statement}`);
  const idFor = (email) => {
    const result = asApi(`SELECT "customerId" FROM "User" WHERE email = '${email}';`);
    const match = result.match(/\bDPX-[A-F0-9]{16}\b/g);
    assert.equal(match?.length, 1, "Expected exactly one well-formed customer ID");
    return match[0];
  };
  const newEmail = "new@customer-id.invalid";
  asApi(`INSERT INTO "User" (email, "passwordHash") VALUES ('${newEmail}', 'fixture');`);
  const ids = [...legacyEmails, newEmail].map(idFor);
  assert.equal(new Set(ids).size, 3);
  asApi(`UPDATE "User" SET "planType" = 'growth', "companyName" = 'Renamed fixture'
    WHERE "customerId" = '${ids[0]}';`);
  assert.equal(idFor(legacyEmails[0]), ids[0]);
  assert.match(asApi(`SELECT "companyName", "planType" FROM "User" WHERE "customerId" = '${ids[0]}';`),
    /Renamed fixture\s*\| growth/);
  assert.throws(() => asApi(`UPDATE "User" SET "customerId" = '${ids[1]}' WHERE "customerId" = '${ids[0]}';`),
    /customer ID cannot be changed/);
  const insertId = (customerId) => asApi(`INSERT INTO "User" (email, "passwordHash", "customerId")
    VALUES ('invalid@customer-id.invalid', 'fixture', '${customerId}');`);
  assert.throws(() => insertId(ids[0]), /User_customerId_key/);
  assert.throws(() => insertId("invalid-id"), /User_customerId_format/);
  asApi(`DELETE FROM "User" WHERE "customerId" IN ('${ids.join("','")}');`);
  checks.push("existing and new accounts receive unique immutable customer IDs; runtime lookup survives a plan and business name change");
  const verified = docker([
    "exec", name, "psql", "-X", "-U", "drapixai_staging", "-d", "drapixai_staging",
    "-f", "/opt/drapixai/verify-database-role.sql",
  ]);
  assert.ok(verified.includes("PASS: runtime DML and audit append work"));
  checks.push("runtime DML, audit append and terms append/read succeed; administrative, DDL, evidence mutation and truncate operations fail");
  const residue = sql('SELECT (SELECT count(*) FROM public."SecurityAuditLog") = 0 AND (SELECT count(*) FROM public."TermsDocument") = 0 AND (SELECT count(*) FROM public."AccountTermsAcceptance") = 0 AND (SELECT count(*) FROM public."User") = 0 AND to_regclass(\'public.drapixai_role_probe\') IS NULL AS clean;');
  assert.match(residue, /\bt\b/);
  checks.push("verifier rolls back synthetic rows and probe table");
} catch (error) {
  failure = redact(error instanceof Error ? error.message : error);
} finally {
  if (created) {
    try { docker(["rm", "-f", "-v", name]); }
    catch (error) { failure = `${failure || ""}\nDisposable container cleanup failed: ${redact(error.message)}`.trim(); }
  }
  fs.rmSync(secretPath, { force: true });
}
const git = (args) => spawnSync("git", args, { encoding: "utf8", windowsHide: true });
const head = git(["rev-parse", "HEAD"]);
const status = git(["status", "--porcelain"]);
const report = {
  scope: "local-disposable-database-not-live-staging", passed: !failure,
  releaseCommit: head.status === 0 ? head.stdout.trim() : null,
  dirtyEntries: status.status === 0 ? status.stdout.split(/\r?\n/).filter(Boolean).length : null,
  generatedAt: new Date().toISOString(), checks, failure,
  sourceSha256: Object.fromEntries(inputs.map((input) => [input,
    crypto.createHash("sha256").update(fs.readFileSync(path.join(root, input))).digest("hex"),
  ])),
};
const reportPath = path.join(evidenceDir, "report.json");
fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
console.log(`Evidence: ${path.relative(root, reportPath)}`);
if (failure) process.exitCode = 1;
