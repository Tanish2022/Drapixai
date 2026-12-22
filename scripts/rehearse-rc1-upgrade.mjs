// Local, synthetic RC1 drill only. Never accepts a database URL or writes launch evidence.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const image = 'postgres@sha256:0ea6700a3b4f0ae6ce746519073558aed4d88a79d8d07622a9a644946c7319c4';
const root = process.cwd();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'rc1-local-'));
const source = path.join(root, 'apps/api/prisma');
const folders = fs.readdirSync(path.join(source, 'migrations')).filter(f => /^\d{14}_/.test(f)).sort();
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(path|systemroot|windir|comspec|temp|tmp|localappdata|appdata|userprofile|programfiles|programdata|pathext|home)$/i.test(key)));
const hash = value => createHash('sha256').update(value).digest('hex');
const check = (ok, name) => { if (!ok) throw Error(name); };
const read = file => fs.readFileSync(path.join(root, 'deploy/staging', file), 'utf8');
let cid, step;
function run(program, args, extra = {}, input, expectedError) {
  const r = spawnSync(program, args, { cwd: temp, env: { ...env, ...extra }, input,
    encoding: 'utf8', windowsHide: true, timeout: 120000 });
  if (expectedError) {
    check(r.status > 0 && r.stderr.includes(expectedError), 'missing expected denial');
    return;
  }
  // Never relay child output on failure (it may contain connection details).
  const code = r.stderr?.match(/(?:ERROR: +|Error: )([A-Z0-9]{5})\b/)?.[1];
  check(r.status === 0, program + ' exit ' + r.status + (code ? ' SQL/Prisma ' + code : ''));
  return r.stdout.trim();
}
const docker = (...args) => run('docker', args);
const exec = (...args) => docker('exec', cid, ...args);
// These names are required by the unmodified staging grant scripts. They exist
// exclusively inside the disposable PostgreSQL instance created below.
const db = 'drapixai_staging';
const sql = (statement, database = db, role = 'neondb_owner') =>
  run('docker', ['exec', '-i', cid, 'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose',
    '-U', 'postgres', '-d', database], {}, 'SET ROLE ' + role + ';\n' + statement);
function ledger(count, database = db) {
  const rows = sql(`SELECT migration_name, checksum, finished_at IS NOT NULL AND rolled_back_at IS NULL
    FROM _prisma_migrations ORDER BY migration_name`, database).split('\n');
  check(rows.length === count && rows.every((row, i) => {
    const file = path.join(source, 'migrations', folders[i], 'migration.sql');
    return row === folders[i] + '|' + hash(fs.readFileSync(file)) + '|t';
  }), 'migration count, checksum or completion mismatch');
}
function snapshot(database) {
  const tables = sql("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY 1", database).split('\n');
  check(tables.every(t => /^\w+$/.test(t)), 'unexpected table');
  const contents = sql(tables.map(t =>
    `SELECT '${t}',count(*),string_agg(to_jsonb(r)::text, E'\\n' ORDER BY to_jsonb(r)::text) FROM "${t}" r;`).join('\n'), database);
  const sequences = sql("SELECT sequencename FROM pg_sequences WHERE schemaname='public' ORDER BY 1", database).split('\n');
  check(sequences.every(t => /^\w+$/.test(t)), 'unexpected sequence');
  const state = sql(sequences.map(t => `SELECT '${t}',last_value,is_called FROM "${t}";`).join('\n'), database);
  return { tables: tables.length, sequences: sequences.length, digest: hash(contents + '\n' + state) };
}
function triggers(database) {
  const result = sql(`SELECT count(*) FROM pg_trigger WHERE tgrelid='"SecurityAuditLog"'::regclass
    AND NOT tgisinternal AND tgenabled='O' AND tgfoid='drapixai_reject_security_audit_mutation()'::regprocedure`, database);
  check(result === '3', 'audit trigger coverage');
  // Only run against our synthetic record. Each operation must raise the specific trigger error.
  for (const stmt of ['UPDATE "SecurityAuditLog" SET outcome=outcome','DELETE FROM "SecurityAuditLog"','TRUNCATE "SecurityAuditLog"']) {
    sql(`BEGIN; DO $$ BEGIN ${stmt}; RAISE EXCEPTION 'unexpected success';
      EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'SecurityAuditLog is append-only' THEN RAISE; END IF;
      END $$; ROLLBACK;`, database);
  }
}
function compose() {
  const key = process.env.DRAPIXAI_S3_KMS_KEY_ID;
  check(/^arn:aws:kms:ap-south-1:\d{12}:key\/[0-9a-f-]{36}$/.test(key), 'Mumbai KMS ARN required');
  const dir = path.join(temp, 'staging');
  fs.mkdirSync(dir);
  fs.mkdirSync(path.join(temp, 'env'));
  for (const service of ['api','web']) fs.writeFileSync(path.join(temp, 'env', service + '.staging.env'), '');
  const args = ['compose', '-p', 'rc1-local'];
  for (const layer of ['edge','neon-cpu','neon-integration']) {
    const file = 'docker-compose.' + layer + '.yml';
    fs.writeFileSync(path.join(dir, file), read(file));
    args.push('-f', path.join(dir, file));
  }
  args.push('config', '--format', 'json');
  const vars = { DRAPIXAI_STAGING_S3_BUCKET: 'synthetic-local', DRAPIXAI_TRYON_INTAKE_ENABLED: '0',
    INTEGRATION_WEB_ORIGIN: 'https://web.example.invalid', INTEGRATION_API_ORIGIN: 'https://api.example.invalid',
    DRAPIXAI_S3_SERVER_SIDE_ENCRYPTION: 'aws:kms', DRAPIXAI_API_RELEASE_IMAGE: 'local/api:test',
    DRAPIXAI_WEB_RELEASE_IMAGE: 'local/web:test', DRAPIXAI_POSTGRES_IMAGE: image, DRAPIXAI_REDIS_IMAGE: 'local/redis:test' };
  run('docker', args, vars, undefined, 'set the approved staging KMS key ARN');
  const { services } = JSON.parse(run('docker', args, { ...vars, DRAPIXAI_S3_KMS_KEY_ID: key }));
  const config = services.api.environment;
  check(!services.postgres && config.DRAPIXAI_API_ENVIRONMENT === 'sandbox' &&
    config.DRAPIXAI_S3_SERVER_SIDE_ENCRYPTION === 'aws:kms' && config.DRAPIXAI_S3_KMS_KEY_ID === key &&
    ['ALLOW_LOCAL_STORAGE_FALLBACK','PUBLIC_ENROLLMENT_ENABLED','PUBLIC_REGISTRATION_ENABLED','TRYON_INTAKE_ENABLED',
      'STRIPE_BILLING_ENABLED','RAZORPAY_BILLING_ENABLED'].every(k => config['DRAPIXAI_' + k] === '0'), 'overlay mismatch');
  console.log('PASS Compose sandbox, exact KMS ARN and missing-key rejection');
}

try {
  step = 'local preflight';
  check(/^(npipe:\/\/|unix:\/\/\/)/.test(docker('context', 'inspect', '--format', '{{.Endpoints.docker.Host}}')), 'local Docker required');
  check(folders.length === 31 && folders.slice(27).join(',') === [
    '20261221000000_merchant_store_domain','20261222000000_tryon_recovery',
    '20261223000000_subscription_quality_orders','20261224000000_founder_developer_terms'].join(','), 'unexpected RC1 migration set');
  compose();
  step = 'provision local PostgreSQL';
  const password = randomBytes(32).toString('hex');
  const id = run('docker', ['run','--pull=never','--rm','-d','--label','drapixai.purpose=rc1-local-upgrade',
    '--tmpfs','/var/lib/postgresql/data:rw,size=256m','--tmpfs','/tmp:rw,size=64m','-p','127.0.0.1::5432',
    '-e','POSTGRES_PASSWORD',image], { POSTGRES_PASSWORD: randomBytes(32).toString('hex') });
  check(/^[0-9a-f]{64}$/.test(id), 'invalid container ID');
  cid = id;
  const address = docker('port', cid, '5432/tcp');
  check(/^127\.0\.0\.1:\d+$/.test(address), 'loopback required');
  for (let i = 0; i < 60; i++) {
    try { exec('pg_isready','-h','127.0.0.1','-U','postgres'); break; } catch { await delay(250); }
  }
  sql(`CREATE ROLE neondb_owner LOGIN PASSWORD '${password}';
    CREATE ROLE drapixai_staging_api NOLOGIN NOINHERIT;
    CREATE ROLE drapixai_staging NOLOGIN;
    CREATE DATABASE drapixai_staging OWNER neondb_owner;
    CREATE DATABASE neondb OWNER neondb_owner;
    CREATE DATABASE rollback_test OWNER neondb_owner;`, 'postgres', 'postgres');
  fs.copyFileSync(path.join(source,'schema.prisma'),path.join(temp,'schema.prisma'));
  fs.mkdirSync(path.join(temp,'migrations'));
  fs.copyFileSync(path.join(source,'migrations/migration_lock.toml'),path.join(temp,'migrations/migration_lock.toml'));
  function migrate(from, to) {
    for (const dir of folders.slice(from, to)) {
      const dest = path.join(temp,'migrations',dir);
      fs.mkdirSync(dest);
      fs.copyFileSync(path.join(source,'migrations',dir,'migration.sql'),path.join(dest,'migration.sql'));
    }
    run(process.execPath,[path.join(root,'apps/api/node_modules/prisma/build/index.js'),'migrate','deploy','--schema','schema.prisma'],
      { DATABASE_URL: `postgresql://neondb_owner:${password}@${address}/${db}`, CHECKPOINT_DISABLE:'1' });
    ledger(to);
  }
  step = 'first 28 migrations';
  migrate(0,28);
  step = 'seed';
  sql(`INSERT INTO "User" (email,"passwordHash","storeDomain","subscriptionId","subscriptionProvider","subscriptionStatus","subscriptionCurrentPeriodEndsAt")
    VALUES ('merchant@example.invalid','disabled','example.invalid','fixture','razorpay','active',now()+interval '1 month');
    INSERT INTO "ApiKey" ("userId","keyHash","domainWhitelist") VALUES (1,'disabled','example.invalid');
    INSERT INTO "UsageReservation" (id,"requestId","userId","apiKeyId",kind,quota,"periodStart","periodEnd","admittedAt")
      VALUES ('job','fixture',1,1,'tryon',50,now(),now()+interval '1 day',now());
    INSERT INTO "DeveloperAccount" ("userId") VALUES (1);
    INSERT INTO "WalletDeposit" ("userId","paymentRef","amountMinor") VALUES (1,'deposit',100000);
    INSERT INTO "SubscriptionCreditPack" ("paymentRef","userId","subscriptionId",credits,"purchasedAt","expiresAt")
      VALUES ('pack',1,'fixture',80,now(),now()+interval '90 days');
    INSERT INTO "SecurityAuditLog" ("actorRole",action,"previousHash","entryHash")
      VALUES ('fixture','local.drill','GENESIS',repeat('a',64));`);
  const before = snapshot(db);
  triggers(db);
  exec('pg_dump','-U','postgres','-Fc','-f','/tmp/before.dump', db);
  console.log('PASS 28 checksums, seeded backup and audit triggers');
  step = 'upgrade';
  migrate(28,31);
  check(sql(`SELECT count(*) FROM "User" u, "UsageReservation" r, "DeveloperAccount" d, "WalletDeposit" w, "SubscriptionCreditPack" p
    WHERE u."subscriptionQuality"='standard' AND r.quality='standard' AND r."recoveryKey" IS NULL AND r.status='reserved'
    AND d.currency='INR' AND d."unitMinor"=800 AND w.currency=d.currency AND w."amountMinor"=100000 AND p.sequence=1 AND p.credits=80`) === '1', 'backfill mismatch');
  triggers(db);
  console.log('PASS 31 checksums, backfills and audit triggers');
  step = 'runtime role';
  sql(read('neon-runtime-grants.sql'));
  sql('GRANT CREATE, USAGE ON SCHEMA public TO drapixai_staging;');
  check(sql(read('verify-database-role.sql'), db, 'drapixai_staging').includes('PASS:'), 'role checks incomplete');
  step = 'test receipt';
  check(sql(`BEGIN;
    INSERT INTO "BillingWebhookEvent" (id,type,livemode,status,"providerCreatedAt","updatedAt","payloadDigest")
      VALUES ('receipt','order.paid',false,'processed',now(),now(),repeat('b',64));
    INSERT INTO "TopUpOrder" (id,"userId","subscriptionId","requestHash",credits,"amountMinor",currency,status)
      VALUES ('order',1,'fixture','request',80,80000,'INR','created');
    UPDATE "TopUpOrder" SET status='paid',"settledBy"='receipt',"providerOrderId"='local',"paymentRef"='second' WHERE id='order';
    SELECT count(*) FROM "SubscriptionCreditPack" WHERE "paymentRef"='second' AND credits=80 AND sequence=2;
    ROLLBACK;`, db, 'drapixai_staging_api') === '1', 'settlement failed');
  console.log('PASS runtime grants, forbidden operations and test receipt settlement');
  step = 'rollback restore';
  exec('pg_restore','--exit-on-error','-U','postgres','-d','rollback_test','/tmp/before.dump');
  ledger(28,'rollback_test');
  const after = snapshot('rollback_test');
  check(after.digest === before.digest && after.tables === before.tables && after.sequences === before.sequences, 'restore mismatch');
  triggers('rollback_test');
  console.log(`PASS rollback to 28, ${after.tables} tables and ${after.sequences} sequences identical, audit triggers intact`);
} catch (error) {
  console.error('FAIL', step, /^[a-zA-Z0-9 ,/.:-]+$/.test(error.message) ? error.message : 'local check failed');
  process.exitCode = 1;
} finally {
  if (cid) docker('rm','-fv',cid);
  fs.rmSync(temp, { recursive:true, force:true });
}
