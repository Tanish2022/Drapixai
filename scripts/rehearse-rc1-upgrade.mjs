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
function settle(database, runtime) {
  check(sql(`BEGIN;
    INSERT INTO "BillingWebhookEvent" (id,type,livemode,status,"providerCreatedAt","updatedAt","payloadDigest")
      VALUES ('receipt','order.paid',false,'processed',now(),now(),repeat('b',64));
    INSERT INTO "TopUpOrder" (id,"userId","subscriptionId","requestHash",credits,"amountMinor",currency,status)
      VALUES ('order',1,'fixture','request',80,80000,'INR','created');
    UPDATE "TopUpOrder" SET status='paid',"settledBy"='receipt',"providerOrderId"='local',"paymentRef"='second' WHERE id='order';
    SELECT count(*) FROM "SubscriptionCreditPack" WHERE "paymentRef"='second' AND credits=80 AND sequence=2;
    ROLLBACK;`, database, runtime) === '1', 'settlement failed');
}

// The fixture has no Neon endpoint. Simulate only the provider's branch
// setting inside this newly-created local PostgreSQL container.
function isolatedGrants() {
  const target = 'drapixai_oci_93f05573';
  const runtime = target + '_api';
  const grant = read('neon-isolated-runtime-grants.sql');
  const branch = "SET neon.branch_id = 'br-wispy-night-a10st2um';";
  const apply = (database, setup, denial, user = 'neondb_owner') =>
    run('docker', ['exec','-i',cid,'psql','-XqAt','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose',
      '-U',user,'-d',database], {}, setup + '\n' + grant, denial);

  apply(db, branch, 'Isolated database required');
  sql(`CREATE DATABASE ${target} OWNER neondb_owner TEMPLATE ${db};`, 'postgres', 'postgres');
  apply(target, branch, 'Isolated runtime role required');
  sql(`CREATE ROLE ${runtime} NOLOGIN NOINHERIT CREATEDB;`, 'postgres', 'postgres');
  ledger(31,target);
  apply(target, branch, 'Direct isolated migration owner required', 'postgres');
  apply(target, '', 'Isolated branch required');
  apply(target, "SET neon.branch_id = 'wrong';", 'Isolated branch required');
  apply(target, branch, 'Unexpected runtime administration', 'neondb_owner');
  sql(`ALTER ROLE ${runtime} NOCREATEDB;`, 'postgres', 'postgres');
  // Exercise a wrong checksum without changing any source file or real ledger.
  const first = folders[0];
  sql(`UPDATE _prisma_migrations SET checksum='invalid' WHERE migration_name='${first}';`, target);
  apply(target, branch, 'Expected the 31 verified RC1 migrations');
  const checksum = hash(fs.readFileSync(path.join(source,'migrations',first,'migration.sql')));
  sql(`UPDATE _prisma_migrations SET checksum='${checksum}' WHERE migration_name='${first}';`, target);
  ledger(31,target);
  check(sql(`SELECT has_table_privilege('${runtime}', 'public."User"', 'SELECT')`,target) === 'f',
    'rejected grant left permissions behind');
  apply(target, branch);
  apply(target, branch);
  console.log('PASS isolated 31/31 ledger and repeat grants, original DB, wrong operator, missing/wrong branch, missing or privileged role and bad checksum refused');

  // Run the complete existing DML/DDL denial suite with local fixture names.
  const probe = read('verify-database-role.sql')
    .replace("current_database() <> 'drapixai_staging'", "current_database() <> '" + target + "'")
    .replace("current_user <> 'drapixai_staging'", "current_user <> 'neondb_owner'")
    .replaceAll('drapixai_staging_api', runtime);
  check(sql(probe,target).includes('PASS:'), 'isolated role denial tests');
  triggers(target);
  check(sql(`SELECT current_user = '${runtime}' AND
    has_column_privilege('"UsageReservation"', 'recoveryKey', 'UPDATE') AND
    has_column_privilege('"SubscriptionChange"', 'status', 'UPDATE') AND
    NOT has_column_privilege('"SubscriptionChange"', 'userId', 'UPDATE') AND
    has_column_privilege('"FounderAward"', 'forfeitedAt', 'UPDATE') AND
    NOT has_column_privilege('"FounderAward"', 'slot', 'UPDATE') AND
    NOT has_any_column_privilege('"FounderInvitation"', 'INSERT') AND
    NOT has_table_privilege('"FounderInvitation"', 'DELETE') AND
    NOT has_column_privilege('"TopUpOrder"', 'credits', 'UPDATE') AND
    NOT has_function_privilege('public.settle_test_pack()', 'EXECUTE')`,target,runtime) === 't',
    'unexpected recovery, top-up or founder privileges');
  settle(target, runtime);
  console.log('PASS isolated role DML, denial suite, receipt settlement, founder column limits and append-only audit triggers');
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

  const inputs = { ...vars, DRAPIXAI_S3_KMS_KEY_ID: key,
    DRAPIXAI_STAGING_GOOGLE_CLIENT_ID: '000000000000-local.apps.googleusercontent.com',
    INTEGRATION_STRIPE: '1', INTEGRATION_RAZORPAY: '1' };
  function render(host) {
    const file = 'docker-compose.oracle-' + host + '.yml';
    fs.writeFileSync(path.join(dir,file), read(file));
    const layers = [...args.slice(0,-3), '-f', path.join(dir,file), 'config'];
    // No host may depend on its peer's private env file.
    const peer = path.join(temp,'env', (host === 'backend' ? 'web' : 'api') + '.staging.env');
    fs.unlinkSync(peer);
    run('docker', [...layers,'--quiet'], inputs);
    const missing = { ...inputs };
    delete missing[host === 'backend' ? 'DRAPIXAI_S3_KMS_KEY_ID' : 'DRAPIXAI_STAGING_GOOGLE_CLIENT_ID'];
    run('docker', [...layers,'--quiet'], missing, undefined,
      host === 'backend' ? 'set the approved staging KMS key ARN' : 'set the drapixai-staging Google web client ID');
    const profile = JSON.parse(run('docker', [...layers,'--format','json'], inputs)).services;
    if (host === 'backend') {
      const defaults = profile.api.environment;
      check(defaults.DRAPIXAI_DISABLE_IDLE_CRONS === '0' && defaults.DRAPIXAI_SHOPIFY_AUTO_PREPARE === '0',
        'backend must run maintenance by default and keep auto-preparation closed');
      for (const [idle, shopify] of [['0', '1'], ['1', '0'], ['1', '1']]) {
        const options = { ...inputs, INTEGRATION_SHOPIFY: shopify, DRAPIXAI_DISABLE_IDLE_CRONS: idle };
        const env = JSON.parse(run('docker', [...layers,'--format','json'], options)).services.api.environment;
        check(env.DRAPIXAI_DISABLE_IDLE_CRONS === idle && env.DRAPIXAI_SHOPIFY_ENABLED === shopify &&
          Object.keys(defaults).every(k => ['DRAPIXAI_DISABLE_IDLE_CRONS', 'DRAPIXAI_SHOPIFY_ENABLED'].includes(k) ||
            defaults[k] === env[k]), 'idle cron and Shopify opt-ins must be independent of other backend settings');
      }
      console.log('PASS Oracle idle crons unset/0/1 with private registration and independent Shopify opt-in');
    } else {
      const arm = { ...inputs, DRAPIXAI_ORACLE_WEB_PLATFORM: 'linux/arm64' };
      run('docker', [...layers, '--quiet'], arm);
      const { web } = JSON.parse(run('docker', [...layers, '--format', 'json'], arm)).services;
      check(web.platform === 'linux/arm64' && profile.web.platform === 'linux/amd64' &&
        JSON.stringify({ ...web, platform: profile.web.platform }) === JSON.stringify(profile.web),
        'ARM64 frontend override must change only the platform');
    }
    check(Object.keys(profile).sort().join(',') === (host === 'backend' ? 'api,redis' : 'web'), 'unexpected services');
    const app = profile.api || profile.web;
    const health = app.healthcheck?.test;
    const probe = profile.api ? '8000/health' : '3000/api/health';
    check(health?.[0] === 'CMD' && health[1] === '/nodejs/bin/node' &&
      health[3].includes("fetch('http://127.0.0.1:" + probe + "'") &&
      health[3].includes("redirect:'error'") && !app.healthcheck.disable, 'unexpected loopback health check');
    const port = app.ports[0];
    check(app.read_only && app.cap_drop.includes('ALL') && app.ports.length === 1 &&
      port.host_ip === '127.0.0.1' && port.published === (profile.api ? '18000' : '13000') &&
      port.target === (profile.api ? 8000 : 3000), 'unexpected host binding');
    check(['PUBLIC_ENROLLMENT_ENABLED','PUBLIC_REGISTRATION_ENABLED','TRYON_INTAKE_ENABLED']
      .every(k => app.environment['DRAPIXAI_' + k] === '0'), 'unexpected open switch');
    fs.writeFileSync(peer, '');
    return profile;
  }
  const { api, redis } = render('backend');
  const a = api.environment;
  check(api.platform === 'linux/arm64' && redis.platform === api.platform && !redis.ports?.length &&
    Object.keys(api.depends_on).join() === 'redis' && api.depends_on.redis.condition === 'service_healthy' &&
    a.DRAPIXAI_API_ENVIRONMENT === 'sandbox' && a.DRAPIXAI_NEON_INTEGRATION === '1' && a.DRAPIXAI_TRUST_PROXY === '1' &&
    a.DRAPIXAI_REQUIRE_NEON_STAGING === '0' && a.DRAPIXAI_PRIVATE_AUTH_CLIENTS === '1' &&
    a.AWS_REGION === 'ap-south-1' && a.DRAPIXAI_S3_SERVER_SIDE_ENCRYPTION === 'aws:kms' &&
    a.DRAPIXAI_S3_KMS_KEY_ID === key && a.DRAPIXAI_ALLOW_LOCAL_STORAGE_FALLBACK === '0' &&
    api.volumes.some(m => m.target === '/run/drapixai-aws' && m.read_only) &&
    api.volumes.some(m => m.target === '/run/secrets/drapixai-api' && m.read_only &&
      m.source.endsWith('isolated-integration-api.json')) &&
    ['STRIPE_BILLING_ENABLED','STRIPE_LIVE_MODE','RAZORPAY_BILLING_ENABLED','SHOPIFY_ENABLED','METERED_API_ENABLED']
      .every(k => a['DRAPIXAI_' + k] === '0'), 'split backend settings');
  console.log('PASS backend config --quiet, ARM64, loopback, private Redis, closed integration switches and missing KMS denial');
  const { web } = render('frontend');
  const w = web.environment;
  check(web.platform === 'linux/amd64' && !Object.keys(web.depends_on || {}).length &&
    web.extra_hosts.includes('staging-api.drapixai.com=10.83.0.4') &&
    web.extra_hosts.includes('drapixai-api.staging.internal=10.83.0.4') &&
    w.DRAPIXAI_API_URL === 'https://staging-api.drapixai.com' && w.DRAPIXAI_API_URL === a.DRAPIXAI_PUBLIC_API_BASE_URL &&
    w.NEXT_PUBLIC_API_BASE_URL === w.DRAPIXAI_API_URL && w.NEXTAUTH_URL === 'https://staging.drapixai.com' &&
    w.NEXTAUTH_URL === a.DRAPIXAI_CORS_ORIGINS && w.NEXT_PUBLIC_WEB_BASE_URL === w.NEXTAUTH_URL &&
    w.DRAPIXAI_GOOGLE_AUTH_ENABLED === '1' && w.GOOGLE_CLIENT_ID === inputs.DRAPIXAI_STAGING_GOOGLE_CLIENT_ID &&
    w.DRAPIXAI_PRIVATE_AUTH_CLIENTS === '1' && w.NODE_TLS_REJECT_UNAUTHORIZED === '1' &&
    w.NODE_EXTRA_CA_CERTS === '/run/drapixai-tls/backend-ca.pem' &&
    web.volumes.some(m => m.read_only && m.target === w.NODE_EXTRA_CA_CERTS && m.bind.create_host_path !== true) &&
    web.volumes.some(m => m.read_only && w.NODE_OPTIONS === '--require=' + m.target) &&
    web.volumes.length === 2, 'split frontend settings');
  console.log('PASS frontend config --quiet, AMD64 and ARM64, private HTTPS, read-only trust mount and missing Google client denial');
}

async function rehearse() {
  step = 'local preflight';
  check(/^(npipe:\/\/|unix:\/\/\/)/.test(docker('context', 'inspect', '--format', '{{.Endpoints.docker.Host}}')), 'local Docker required');
  check(folders.length === 31 && folders.slice(27).join(',') === [
    '20261221000000_merchant_store_domain','20261222000000_tryon_recovery',
    '20261223000000_subscription_quality_orders','20261224000000_founder_developer_terms'].join(','), 'unexpected RC1 migration set');
  compose();
  if (process.argv[2] === '--compose-only') return;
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
  step = 'isolated grants';
  isolatedGrants();
  step = 'runtime role';
  sql(read('neon-runtime-grants.sql'));
  sql('GRANT CREATE, USAGE ON SCHEMA public TO drapixai_staging;');
  check(sql(read('verify-database-role.sql'), db, 'drapixai_staging').includes('PASS:'), 'role checks incomplete');
  step = 'test receipt';
  settle(db, 'drapixai_staging_api');
  console.log('PASS runtime grants, forbidden operations and test receipt settlement');
  step = 'rollback restore';
  exec('pg_restore','--exit-on-error','-U','postgres','-d','rollback_test','/tmp/before.dump');
  ledger(28,'rollback_test');
  const after = snapshot('rollback_test');
  check(after.digest === before.digest && after.tables === before.tables && after.sequences === before.sequences, 'restore mismatch');
  triggers('rollback_test');
  console.log(`PASS rollback to 28, ${after.tables} tables and ${after.sequences} sequences identical, audit triggers intact`);
}

try {
  await rehearse();
} catch (error) {
  console.error('FAIL', step, /^[a-zA-Z0-9 ,/.:-]+$/.test(error.message) ? error.message : 'local check failed');
  process.exitCode = 1;
} finally {
  if (cid) docker('rm','-fv',cid);
  fs.rmSync(temp, { recursive:true, force:true });
}
