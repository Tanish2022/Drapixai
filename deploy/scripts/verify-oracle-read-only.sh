#!/usr/bin/env bash
# Read-only helper for an isolated candidate API container.
# Repeat in the private web VM terminal for the HTTPS Google login check.
# No database URLs, signing keys or credentials should be entered here.
bash <<'DRAPIX_READ_ONLY'
set -euo pipefail
inventory=$(sudo -n docker ps --no-trunc --format '{{.ID}} {{.Names}} {{.Image}} {{.Label "com.docker.compose.service"}}')
found=0
failed=0
for role in api web; do
  ids=$(printf '%s\n' "$inventory" | awk -v role="$role" '
    tolower($2 " " $3) ~ /drapix/ && ($4==role || ($4=="" && tolower($2) ~ ("(^|[-_.])" role "([-_.]|$)"))) {print $1}')
  if [[ -z "$ids" ]]; then continue; fi
  if [[ ! "$ids" =~ ^[a-f0-9]{64}$ ]]; then echo "$role ambiguous, refusing"; exit 2; fi
  found=1
  sha=$(sudo -n docker inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$ids")
  if [[ ! "$sha" =~ ^[a-f0-9]{40}$ ]]; then sha=unverified; fi
  health=$(sudo -n docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}no-healthcheck{{end}}' "$ids")
  printf '%s revision=%s health=%s\n' "$role" "$sha" "$health"
  if ! timeout 65s sudo -n docker exec -i -e DEBUG= -e NODE_DEBUG= -e NODE_OPTIONS= "$ids" /nodejs/bin/node - "$role" 2>/dev/null <<'DRAPIX_NODE' | grep '^DRAPIX_CHECK '; then
'use strict';
const env = process.env;
const role = process.argv[2];
const out = {role};
const present = v => Boolean(v && v.trim());
const https = v => { try { const u = new URL(v); return u.protocol === 'https:' && !u.username && !u.password; } catch { return false; } };
let stage = 'profile';
let db;
async function preflight() {
  if (role === 'web') {
    out.httpsGoogleOAuthConfigured = (env.DRAPIXAI_GOOGLE_AUTH_ENABLED ?? env.NEXT_PUBLIC_GOOGLE_AUTH_ENABLED ?? '1') === '1'
      && https(env.NEXTAUTH_URL) && https(env.DRAPIXAI_API_URL || env.NEXT_PUBLIC_API_BASE_URL)
      && [env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, env.DRAPIXAI_AUTH_SYNC_TOKEN, env.NEXTAUTH_SECRET].every(present);
    return;
  }
  if (role !== 'api') throw Error();
  const provider = (env.DRAPIXAI_SECRETS_PROVIDER || 'env').trim().toLowerCase();
  if (!['env','mounted-file'].includes(provider)) throw Error();
  if (provider === 'mounted-file') await require('./dist/lib/external-secrets.js').loadExternalSecrets();
  out.s3KmsConfigured = present(env.S3_BUCKET) && env.AWS_REGION === 'ap-south-1' && !env.S3_ENDPOINT
    && env.DRAPIXAI_S3_SERVER_SIDE_ENCRYPTION === 'aws:kms' && present(env.DRAPIXAI_S3_KMS_KEY_ID);
  out.httpsApiOrigin = https(env.DRAPIXAI_PUBLIC_API_BASE_URL);
  out.httpsWebOrigin = https(env.DRAPIXAI_WEB_BASE_URL);
  out.auditKeyPresent = (env.DRAPIXAI_AUDIT_LOG_SECRET || '').trim().length >= 32;
  stage = 'isolated_target_guard';
  const {stagingService,normalizeNeonStagingUrl} = require('./dist/lib/neon-staging.js');
  if (stagingService(env) !== 'isolated-api-service') throw Error();
  const u = new URL(normalizeNeonStagingUrl(env.DATABASE_URL,'isolated-api-service'));
  u.searchParams.set('connection_limit','1');
  out.isolatedProfile = true;
  out.database = u.pathname.slice(1);
  out.site = 'isolated';
  out.redisPing = false;
  let cache;
  try {
    if (!/^rediss?:\/\//.test(env.REDIS_URL || '')) throw Error();
    cache = require('redis').createClient({url:env.REDIS_URL, socket:{connectTimeout:3500, reconnectStrategy:false}});
    cache.on('error', () => {});
    await cache.connect();
    out.redisPing = await cache.ping() === 'PONG';
  } catch {} finally { if (cache?.isOpen) await cache.disconnect().catch(()=>{}); }
  stage = 'runtime_signer';
  if (!out.auditKeyPresent) throw Error();
  // Require the release verifier. Older images cannot attest MFA readability.
  stage = 'continuity_verifier_required';
  const {checkStagingContinuity} = require('./dist/lib/staging-continuity.js');
  if (typeof checkStagingContinuity !== 'function') throw Error();
  const {PrismaClient} = require('@prisma/client');
  db = new PrismaClient({datasourceUrl:u.href, log:[]});
  stage = 'signature_and_mfa_check';
  const report = await db.$transaction(tx => checkStagingContinuity(tx,'isolated-api-service'),
    {isolationLevel:'RepeatableRead',timeout:30000,maxWait:15000});
  const {audit,mfa} = report;
  if (!Number.isSafeInteger(audit.minimumRows) || audit.minimumRows < 242 ||
      !Number.isSafeInteger(audit.rows) || audit.rows < audit.minimumRows ||
      audit.verified !== audit.rows || audit.unverified !== 0 || audit.malformed !== 0 ||
      mfa.enabled < 8 || mfa.enabled !== mfa.stored || mfa.readable !== mfa.enabled || !mfa.aligned ||
      audit.linkBreaks !== 0 || audit.rows < 242 || !report.verifiedReadOnlyTarget ||
      !report.continuityPassed || !audit.passed || !mfa.passed) process.exitCode = 1;
  Object.assign(out,report);
}
preflight().catch(() => {out.failedAt = stage; process.exitCode = 1;}).finally(async () => {
  if (db) await db.$disconnect().catch(() => {out.disconnectFailed=true; process.exitCode=1;});
  process.stdout.write('DRAPIX_CHECK ' + JSON.stringify(out) + '\n');
});
DRAPIX_NODE
    echo "$role verification incomplete or failed"
    failed=1
  fi
done
if (( !found )); then echo 'No unique running DrapixAI API or web service identified.'; exit 2; fi
exit "$failed"
DRAPIX_READ_ONLY
