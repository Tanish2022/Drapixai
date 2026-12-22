import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { readMigrationFiles, inspectMigrationHistory } from '../deploy/scripts/verify-migration-history.mjs';
import { createRequire } from 'node:module';

assert.equal(process.argv.length, 2);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const id = crypto.randomBytes(8).toString('hex'), name = `drapixai-db-release-${id}`, label = `drapixai.database-release=${id}`;
const out = path.join(root, 'runtime/launch-evidence', `database-release-${id}`); fs.mkdirSync(out, { recursive: true });
const password = crypto.randomBytes(32).toString('hex'), runtimePassword = crypto.randomBytes(32).toString('hex');
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(path|systemroot|windir|comspec|temp|tmp|localappdata|appdata|userprofile|programfiles|programdata|pathext|docker_config)$/i.test(key)));
const redact = s => String(s || '').replaceAll(password, '[redacted]').replaceAll(runtimePassword, '[redacted]');
const run = (exe, args, options = {}) => spawnSync(exe, args, { cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 60_000, maxBuffer: 2*1024*1024, ...options });
const docker = (args, options) => run('docker', args, options);
const must = r => { assert.equal(r.status, 0, redact(r.error?.message || r.stderr || r.stdout)); return r.stdout.trim(); };
const sql = (text, role = 'neondb_owner', database = 'drapixai_staging') => must(docker(['exec', '-i', name, 'psql', '-h', '127.0.0.1', '-X', '-q', '-t', '-A', '-U', role, '-d', database, '-v', 'ON_ERROR_STOP=1'], { input: text }));
const policy = (file, role = 'neondb_owner') => sql(fs.readFileSync(path.join(root, file), 'utf8'), role);
const local = readMigrationFiles();
// Keep an explicit release boundary. An additional, missing or renamed migration requires review.
const reviewedMigrations = [
  '20260713150000_initial_launch_schema',
  '20260714143000_api_key_kinds',
  '20260715120000_verification_code_attempts',
  '20260716090000_default_light_theme',
  '20260719120000_security_session_lifecycle',
  '20260719170000_immutable_security_audit_log',
  '20260729180000_public_api_v1',
  '20260816232000_secure_stripe_billing',
  '20260907010000_block_security_audit_truncate',
  '20261017000000_quota_reservations',
  '20261017120000_admin_mfa_replay',
  '20261019110000_account_terms_acceptance',
  '20261027130000_shopify_expiring_tokens',
  '20261030090000_shopify_catalog_reliability',
  '20261031090000_email_delivery_events',
  '20261105090000_billing_event_digest_and_period_start',
  '20261124090000_razorpay_test_subscriptions',
  '20261124100000_merchant_customer_id',
  '20261207000000_metered_api_billing',
  '20261207010000_merchant_authenticator',
  '20261208010000_dashboard_storefront_read_indexes',
  '20261217010000_confirmed_delivery',
  '20261217020000_developer_controls',
  '20261217030000_subscription_credits',
  '20261217040000_store_ownership',
  '20261217050000_google_identity',
  '20261218000000_developer_funding',
  '20261221000000_merchant_store_domain',
  '20261222000000_tryon_recovery',
  '20261223000000_subscription_quality_orders',
  '20261224000000_founder_developer_terms',
];

assert.deepEqual(local.map(row => row.name), reviewedMigrations);
const report = { passed: false, scope: 'Owned disposable PostgreSQL only; actual Prisma 12-to-31 migration, seeded data, backup/restore and both runtime policies; no live credentials/providers/GPU', checks: [], sourceSha256: {} };
const pass = text => report.checks.push(text);
let prisma;
try {
  const image = 'postgres@sha256:0ea6700a3b4f0ae6ce746519073558aed4d88a79d8d07622a9a644946c7319c4';
  const metadata = JSON.parse(must(docker(['image', 'inspect', image])))[0]; report.image = { reference: image, id: metadata.Id };
  must(docker(['run', '--pull=never', '-d', '--name', name, '--label', label, '--memory', '768m', '--cpus', '2', '--pids-limit', '128', '--tmpfs', '/var/lib/postgresql/data:rw,size=384m', '-p', '127.0.0.1::5432', '-e', 'POSTGRES_PASSWORD', '-e', 'POSTGRES_DB=drapixai_staging', metadata.Id], { env: { ...env, POSTGRES_PASSWORD: password } }));
  let ready = false; for (let n=0;n<60;n++) { const probe=docker(['exec', name, 'psql', '-h', '127.0.0.1', '-U', 'postgres', '-d', 'drapixai_staging', '-t', '-A', '-c', 'SELECT 1']); if(probe.status===0&&probe.stdout.trim()==='1'){ready=true;break;} await delay(250); } assert.ok(ready);
  sql(`CREATE ROLE neondb_owner LOGIN CREATEROLE NOINHERIT PASSWORD '${password}'; CREATE ROLE drapixai_staging LOGIN SUPERUSER; CREATE ROLE drapixai_staging_api LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD '${runtimePassword}'; ALTER DATABASE drapixai_staging OWNER TO neondb_owner; CREATE DATABASE neondb OWNER neondb_owner;`, 'postgres');
  const address = must(docker(['port', name, '5432/tcp'])); assert.match(address, /^127\.0\.0\.1:\d+$/);
  const url = `postgresql://neondb_owner:${password}@${address}/drapixai_staging`;
  const cliEnv = { ...env, DATABASE_URL: url, CHECKPOINT_DISABLE: '1', PRISMA_HIDE_UPDATE_MESSAGE: '1' };
  const cli = path.join(root, 'apps/api/node_modules/prisma/build/index.js');
  const firstSchema = path.join(out, 'prefix/prisma/schema.prisma'); fs.mkdirSync(path.dirname(firstSchema), { recursive: true });
  fs.copyFileSync(path.join(root, 'apps/api/prisma/schema.prisma'), firstSchema);
  fs.mkdirSync(path.join(path.dirname(firstSchema), 'migrations'), { recursive: true });
  fs.copyFileSync(path.join(root, 'apps/api/prisma/migrations/migration_lock.toml'), path.join(path.dirname(firstSchema), 'migrations/migration_lock.toml'));
  // A distinct schema directory controls which immutable SQL files Prisma sees.
  for (const row of local.slice(0,12)) { const dest=path.join(path.dirname(firstSchema),'migrations',row.name); fs.mkdirSync(dest,{recursive:true}); fs.copyFileSync(path.join(root,'apps/api/prisma/migrations',row.name,'migration.sql'),path.join(dest,'migration.sql')); }
  const initial = run(process.execPath, [cli,'migrate','deploy','--schema',firstSchema], { env:cliEnv, timeout:120_000 }); must(initial); fs.writeFileSync(path.join(out,'initial-deploy.log'),redact(initial.stdout));
  const require=createRequire(path.join(root,'apps/api/package.json')); const {PrismaClient}=require('@prisma/client'); prisma=new PrismaClient({datasources:{db:{url}},log:[]});
  const pending=await inspectMigrationHistory(prisma); assert.equal(pending.appliedCount,12); assert.equal(pending.pendingCount,19); assert.deepEqual(pending.pendingMigrations, reviewedMigrations.slice(12)); pass('Canonical read-only history accepts the matched 12-migration prefix and lists exactly nineteen pending migrations');
  sql(`INSERT INTO "User" (email,"passwordHash","companyName") VALUES ('fixture@invalid.test','not-a-login','Synthetic'); INSERT INTO "ShopifyInstallation" ("shopDomain","encryptedAccessToken",scopes,status,"updatedAt") VALUES ('active.myshopify.com','synthetic-token','read_products,write_app_proxy','active',CURRENT_TIMESTAMP),('gone.myshopify.com','synthetic-token','read_products,write_app_proxy','uninstalled',CURRENT_TIMESTAMP); INSERT INTO "CatalogProduct" ("userId","productId",source,"preparationStatus","updatedAt") SELECT id,'legacy-shopify','shopify:active.myshopify.com','processing',CURRENT_TIMESTAMP FROM "User"; INSERT INTO "CatalogProduct" ("userId","productId",source,"preparationStatus","updatedAt") SELECT id,'other-source','manual','processing',CURRENT_TIMESTAMP FROM "User";`);
  sql(`UPDATE "User" SET "storeVerificationToken"='synthetic-pending' WHERE email='fixture@invalid.test';
    INSERT INTO "ApiKey" ("userId","keyHash","domainWhitelist","kind","isActive")
    SELECT u.id,'fixture-'||v.n,v.domain,v.kind,false FROM "User" u CROSS JOIN (VALUES
      (1,'pending.example.invalid','dashboard'),(2,'*','dashboard'),(3,'different.example.invalid','manual')
    ) v(n,domain,kind) WHERE u.email='fixture@invalid.test' ORDER BY v.n;`);
  const seed=sql(`SELECT json_agg(t ORDER BY id) FROM "User" t; SELECT string_agg("productId"||':'||"preparationStatus",',' ORDER BY "productId") FROM "CatalogProduct";`);
  sql(`INSERT INTO "BillingWebhookEvent" (id,type,livemode,status,"updatedAt") VALUES ('evt_disposable_legacy','invoice.paid',false,'processed',CURRENT_TIMESTAMP);`);
  must(docker(['exec',name,'pg_dump','-U','neondb_owner','-d','drapixai_staging','--format=custom','--no-owner','--no-acl','--file=/tmp/prefix.dump']));
  const dumpHash=must(docker(['exec',name,'sha256sum','/tmp/prefix.dump'])).split(' ')[0]; assert.match(dumpHash,/^[a-f0-9]{64}$/); must(docker(['exec',name,'pg_restore','--list','/tmp/prefix.dump'])); pass('Seeded pre-change schema/data backed up inside the disposable container with a verified custom archive and digest');
  const deploy=run(process.execPath,[cli,'migrate','deploy','--schema','apps/api/prisma/schema.prisma'],{env:cliEnv,timeout:120_000}); must(deploy); fs.writeFileSync(path.join(out,'pending-deploy.log'),redact(deploy.stdout));
  assert.equal((await inspectMigrationHistory(prisma)).pendingCount,0);
  assert.equal(sql(`SELECT "storeDomain" FROM "User" WHERE email='fixture@invalid.test' AND "verifiedStoreDomain" IS NULL AND "storeVerifiedAt" IS NULL AND "storeVerificationToken"='synthetic-pending';`),'pending.example.invalid');
  pass('Pending store survives a wildcard login without inheriting manual scopes or gaining ownership');
  assert.equal(sql(`SELECT count(*) FROM "ShopifyInstallation" WHERE "encryptedRefreshToken" IS NULL AND "accessTokenExpiresAt" IS NULL AND "refreshTokenExpiresAt" IS NULL;`),'2');
  assert.equal(sql(`SELECT "catalogRequestedVersion"||':'||("catalogNextAttemptAt" IS NOT NULL)::text FROM "ShopifyInstallation" WHERE status='active';`),'1:true');
  assert.equal(sql(`SELECT "catalogRequestedVersion"||':'||("catalogNextAttemptAt" IS NULL)::text FROM "ShopifyInstallation" WHERE status='uninstalled';`),'0:true');
  assert.equal(sql(`SELECT "preparationStatus"||':'||"preparationError" FROM "CatalogProduct" WHERE "productId"='legacy-shopify';`),'reconciliation_required:SHOPIFY_LEGACY_PREPARATION_RECONCILIATION_REQUIRED');
  assert.equal(sql(`SELECT "preparationStatus" FROM "CatalogProduct" WHERE "productId"='other-source';`),'processing');
  assert.equal(sql(`SELECT ("payloadDigest" IS NULL)::text FROM "BillingWebhookEvent" WHERE id='evt_disposable_legacy';`),'true');
  assert.throws(() => sql(`UPDATE "BillingWebhookEvent" SET "payloadDigest"='bad' WHERE id='evt_disposable_legacy';`));
  assert.equal(sql(`SELECT ("subscriptionCurrentPeriodStartsAt" IS NULL)::text FROM "User" WHERE email='fixture@invalid.test';`),'true');
  assert.throws(() => sql(`UPDATE "User" SET "subscriptionCurrentPeriodStartsAt"=CURRENT_TIMESTAMP WHERE email='fixture@invalid.test';`));
  pass('Billing migration preserves historical receipts and periods, and rejects invalid digests or inconsistent period boundaries');
  assert.match(sql(`SELECT "customerId" FROM "User" WHERE email='fixture@invalid.test';`), /^DPX-[A-F0-9]{16}$/);
  pass('Prisma deploy preserves the legacy merchant with a new customer ID, requires fresh legacy Shopify authorization, schedules active sync and fences only legacy Shopify in-flight preparation');
  must(run(process.execPath,[cli,'migrate','diff','--from-schema-datasource','apps/api/prisma/schema.prisma','--to-schema-datamodel','apps/api/prisma/schema.prisma','--exit-code'],{env:cliEnv,timeout:120_000})); pass('Actual native Prisma schema diff reports no datamodel drift after all 31 migrations');
  must(docker(['exec','-i',name,'sh','-c','mkdir -p /run/secrets && cat > /run/secrets/api_database_password'],{input:runtimePassword}));
  const shellPolicy=(file)=>must(docker(['exec','-i','-e','POSTGRES_USER=drapixai_staging','-e','POSTGRES_DB=drapixai_staging',name,'bash'],{input:fs.readFileSync(path.join(root,file),'utf8')}));
  // Deliberately reproduce the exact pre-fix grant primitives with synthetic
  // rows; never import an unsafe production policy into the fixed release.
  sql('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO drapixai_staging_api;');
  const recipient='a'.repeat(64),provider='11111111-1111-4111-8111-111111111111';
  sql(`INSERT INTO "EmailRecipientSuppression" ("recipientHash",reason,priority,"providerEmailId","updatedAt") VALUES ('${recipient}','complaint',2,'${provider}',CURRENT_TIMESTAMP);`);
  assert.equal(sql(`WITH removed AS (DELETE FROM "EmailRecipientSuppression" RETURNING 1) SELECT count(*) FROM removed;`,'drapixai_staging_api'),'1'); pass('Pre-fix Neon provisioning reproduces actual complaint-block deletion under the runtime login in the disposable fixture');
  sql('ALTER DEFAULT PRIVILEGES FOR ROLE drapixai_staging IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO drapixai_staging_api;','drapixai_staging');
  sql('CREATE TABLE public.unknown_before_review (id serial);','drapixai_staging');
  sql('INSERT INTO public.unknown_before_review VALUES (1);','drapixai_staging_api'); pass('Pre-fix generic provisioning reproduces automatic runtime write access to a new unreviewed table');
  shellPolicy('deploy/staging/provision-database-role.sh'); shellPolicy('deploy/staging/provision-database-role.sh');
  const verifyGrantPolicy=(tag, profile, extraDenied={})=>{
    assert.ok(['generic', 'neon'].includes(profile));
    const integration = profile === 'neon';
    // Check effective privileges, including column grants that a table-only check misses.
    const restricted = {
      SecurityAuditLog: 'INSERT,SELECT', TermsDocument: 'INSERT,SELECT',
      AccountTermsAcceptance: 'INSERT,SELECT', EmailDeliveryEvent: 'DELETE,INSERT,SELECT',
      EmailRecipientSuppression: 'INSERT,SELECT,UPDATE', ApiUsageBill: 'INSERT,SELECT,UPDATE',
      UsageReservation: 'INSERT,SELECT,UPDATE', DeveloperAccount: 'SELECT',
      WalletDeposit: 'SELECT', SubscriptionCreditPack: 'SELECT', DeveloperFundingEvent: '',
      StoreTrialClaim: 'INSERT,SELECT', SubscriptionDraw: 'INSERT,SELECT',
      // Generic provisioning has no access to the new commercial tables.
      FounderInvitation: integration ? 'SELECT' : '',
      FounderAward: integration ? 'INSERT,SELECT' : '',
      FounderStore: integration ? 'INSERT,SELECT' : '',
      SubscriptionChange: integration ? 'INSERT,SELECT' : '',
      TopUpOrder: integration ? 'SELECT' : '',
    };
    const ordinary = [
      'User', 'ApiKey', 'ApiIdempotencyRecord', 'Usage', 'UsageDaily', 'BillingUsagePeriod',
      'EmailLog', 'Render', 'TryOnResult', 'TryOnFeedback', 'Garment', 'CatalogProduct',
      'ShopifyInstallation', 'ShopifyTokenLease', 'ShopifySyncRun', 'ShopifyWebhookEvent',
      'BillingCheckoutAttempt', 'BillingWebhookEvent', 'WebhookEndpoint', 'WebhookDelivery',
      'CatalogPreparationLease', 'ShopifyPreparationJob', 'GarmentMatch', 'WebsiteEvent',
      'VerificationCode', 'MerchantAuthenticator',
    ];
    const expected = {...Object.fromEntries(ordinary.map(name=>[name,'DELETE,INSERT,SELECT,UPDATE'])), ...restricted};
    const models = [...fs.readFileSync(path.join(root,'apps/api/prisma/schema.prisma'),'utf8').matchAll(/^model (\w+) \{/gm)].map(match=>match[1]);
    assert.deepEqual(models.sort(), Object.keys(expected).sort(), 'Every model needs an explicit grant review');
    const actual = sql(`SELECT json_object_agg(relname, permissions) FROM (
      SELECT c.relname, coalesce(string_agg(p, ',' ORDER BY p COLLATE "C")
        FILTER (WHERE has_table_privilege('drapixai_staging_api', c.oid, p)), '') AS permissions
      FROM pg_class c CROSS JOIN unnest(ARRAY['DELETE','INSERT','REFERENCES','SELECT','TRIGGER','TRUNCATE','UPDATE']) p
      WHERE c.relnamespace='public'::regnamespace AND c.relkind='r'
      GROUP BY c.oid, c.relname) reviewed;`);
    assert.deepEqual(JSON.parse(actual), {...expected, _prisma_migrations:'', unknown_before_review:'', ...extraDenied}, tag);
    const columns = sql(`SELECT c.relname||'.'||a.attname||':'||p
      FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid
      CROSS JOIN unnest(ARRAY['INSERT','UPDATE','SELECT','REFERENCES']) p
      WHERE c.relnamespace='public'::regnamespace AND c.relkind='r' AND a.attnum>0 AND NOT a.attisdropped
        AND NOT has_table_privilege('drapixai_staging_api', c.oid, p)
        AND has_column_privilege('drapixai_staging_api', c.oid, a.attnum, p)
      ORDER BY 1;`);
    const expectedColumns = ['DeveloperAccount.userId:INSERT', 'SubscriptionCreditPack.voidedAt:UPDATE'];
    if (integration) expectedColumns.push(
      'DeveloperAccount.currency:INSERT', 'DeveloperAccount.unitMinor:INSERT',
      'SubscriptionChange.status:UPDATE',
      ...['subscriptionId','startsAt','endsAt','dueAt','forfeitedAt'].map(c => 'FounderAward.' + c + ':UPDATE'),
      ...['id','userId','subscriptionId','requestHash','credits','amountMinor','currency','status'].map(c => 'TopUpOrder.' + c + ':INSERT'),
      ...['status','providerOrderId','paymentRef','settledBy'].map(c => 'TopUpOrder.' + c + ':UPDATE'),
    );
    assert.deepEqual(columns.split(/\r?\n/).sort(), expectedColumns.sort(), tag);
    assert.equal(sql("SELECT has_sequence_privilege('drapixai_staging_api','unknown_before_review_id_seq','USAGE,SELECT,UPDATE');"),'f');
    sql(`INSERT INTO "EmailRecipientSuppression" ("recipientHash",reason,priority,"providerEmailId","updatedAt") VALUES ('${recipient}','complaint',2,'${provider}',CURRENT_TIMESTAMP) ON CONFLICT DO NOTHING;`);
    assert.equal(sql(`SELECT has_table_privilege('drapixai_staging_api','"EmailRecipientSuppression"','DELETE') OR has_table_privilege('drapixai_staging_api','"EmailRecipientSuppression"','TRUNCATE') OR has_table_privilege('drapixai_staging_api','"EmailDeliveryEvent"','UPDATE') OR has_table_privilege('drapixai_staging_api','unknown_before_review','SELECT,INSERT,UPDATE,DELETE');`),'f');
    for(const statement of ['DELETE FROM "EmailRecipientSuppression"','TRUNCATE "EmailRecipientSuppression"','UPDATE "EmailDeliveryEvent" SET "eventType"=\'email.sent\'','SELECT * FROM _prisma_migrations','INSERT INTO unknown_before_review VALUES (2)']){
      const denied=docker(['exec','-i',name,'psql','-X','-q','-U','drapixai_staging_api','-d','drapixai_staging','-v','ON_ERROR_STOP=1'],{input:statement}); assert.notEqual(denied.status,0); assert.match(denied.stderr,/permission denied/);
    }
    sql('BEGIN; INSERT INTO "ShopifyTokenLease" ("shopDomain",owner,"expiresAt") VALUES (\'fixture.myshopify.com\',\'fixture\',CURRENT_TIMESTAMP); DELETE FROM "ShopifyTokenLease" WHERE "shopDomain"=\'fixture.myshopify.com\'; INSERT INTO "EmailDeliveryEvent" ("webhookId","providerEmailId","recipientHash","eventType","eventDigest","occurredAt") VALUES (\'msg_grant_probe\',\'11111111-1111-4111-8111-111111111111\',repeat(\'b\',64),\'email.sent\',repeat(\'c\',64),CURRENT_TIMESTAMP); DELETE FROM "EmailDeliveryEvent" WHERE "webhookId"=\'msg_grant_probe\'; ROLLBACK;','drapixai_staging_api');
    pass(tag+' preserves reviewed app/event DML while denying block erasure, event mutation, migration access and unknown-table access');
  };
  verifyGrantPolicy('Repeated generic provisioning', 'generic');
  policy('deploy/staging/verify-database-role.sql','drapixai_staging'); pass('Existing real SQL verifier still passes application DML, append-only audit/terms and administration/DDL refusal');
  // Separate bootstrap owners coexist only in this combined fixture. Hand the
  // synthetic extra relation to the Neon owner before its owner-scoped policy.
  sql('ALTER TABLE unknown_before_review OWNER TO neondb_owner;','postgres');
  policy('deploy/staging/neon-runtime-grants.sql'); policy('deploy/staging/neon-runtime-grants.sql');
  verifyGrantPolicy('Repeated Neon provisioning', 'neon');
  for(const role of ['neondb_owner','drapixai_staging']){
    const suffix=role==='neondb_owner'?'neon':'generic'; sql(`CREATE TABLE public.future_${suffix} (id serial); CREATE FUNCTION public.future_${suffix}_fn() RETURNS integer LANGUAGE sql AS 'SELECT 1';`,role);
    assert.equal(sql(`SELECT has_table_privilege('drapixai_staging_api','future_${suffix}','SELECT,INSERT,UPDATE,DELETE') OR has_sequence_privilege('drapixai_staging_api','future_${suffix}_id_seq','USAGE,SELECT,UPDATE') OR has_function_privilege('drapixai_staging_api','future_${suffix}_fn()','EXECUTE');`),'f');
  }
  pass('Both migration-owner and generic-owner future tables, sequences and functions remain inaccessible by default');
  for(const file of ['deploy/staging/neon-shopify-token-grants.proposed.sql','deploy/staging/neon-shopify-preparation-grants.proposed.sql','deploy/staging/neon-email-events-grants.proposed.sql']){policy(file);policy(file);}
  verifyGrantPolicy('All proposed incremental grants', 'neon', {future_neon:'',future_generic:''}); pass('Incremental staging grants apply repeatably only after the actual reviewed ledger exists');
  const beforeWrong=sql(`SELECT has_table_privilege('drapixai_staging_api','"EmailRecipientSuppression"','DELETE');`);
  const wrong=docker(['exec','-i',name,'psql','-X','-q','-U','neondb_owner','-d','neondb','-v','ON_ERROR_STOP=1'],{input:fs.readFileSync(path.join(root,'deploy/staging/neon-email-events-grants.proposed.sql'),'utf8')}); assert.notEqual(wrong.status,0); assert.equal(sql(`SELECT has_table_privilege('drapixai_staging_api','"EmailRecipientSuppression"','DELETE');`),beforeWrong); pass('Wrong database refuses the email grant transaction without changing staging privileges');
  sql('CREATE DATABASE prefix_restore OWNER neondb_owner;','postgres');
  must(docker(['exec',name,'pg_restore','-U','neondb_owner','-d','prefix_restore','--no-owner','--no-acl','--single-transaction','--exit-on-error','/tmp/prefix.dump']));
  assert.equal(sql(`SELECT json_agg(t ORDER BY id) FROM "User" t; SELECT string_agg("productId"||':'||"preparationStatus",',' ORDER BY "productId") FROM "CatalogProduct";`,'neondb_owner','prefix_restore'),seed);
  assert.equal(sql(`SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;`,'neondb_owner','prefix_restore'),'12'); report.backupSha256=dumpHash; pass('Owned backup restores into a separate database with exact seeded rows and the original twelve-entry migration ledger');
  report.passed=true;
} catch(error){report.failure=redact(error.message);process.exitCode=1;}
finally{
  try{await prisma?.$disconnect();}catch{report.passed=false;process.exitCode=1;}
  const owned=docker(['ps','-aq','--filter',`label=${label}`]);report.ownedFixturesRemoved=owned.status===0;
  if(owned.status===0)for(const cid of owned.stdout.trim().split(/\s+/).filter(Boolean))if(!/^[a-f0-9]{12,64}$/.test(cid)||docker(['rm','-fv',cid]).status!==0)report.ownedFixturesRemoved=false;
  if(!report.ownedFixturesRemoved){report.passed=false;process.exitCode=1;}
  const files=['scripts/verify-database-release-preparation.mjs','apps/api/prisma/schema.prisma','apps/api/src/lib/neon-migration-history.ts','apps/api/src/scripts/manage-neon-staging-database.ts','deploy/staging/neon-runtime-grants.sql','deploy/staging/provision-database-role.sh','deploy/staging/verify-database-role.sql','deploy/staging/neon-shopify-token-grants.proposed.sql','deploy/staging/neon-shopify-preparation-grants.proposed.sql','deploy/staging/neon-email-events-grants.proposed.sql',...local.map(row=>`apps/api/prisma/migrations/${row.name}/migration.sql`)];
  report.sourceSha256=Object.fromEntries(files.map(f=>[f,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,f))).digest('hex')])); report.recordedAt=new Date().toISOString(); fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({passed:report.passed,checks:report.checks.length,ownedFixturesRemoved:report.ownedFixturesRemoved,evidence:path.relative(root,path.join(out,'report.json')),failure:report.failure}));
}
