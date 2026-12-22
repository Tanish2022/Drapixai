export const NEON_STAGING = Object.freeze({
  projectId:'lucky-sky-76842429', branchId:'br-wispy-night-a10st2um',
  host:'ep-lingering-field-a16n4dyo.ap-southeast-1.aws.neon.tech',
  database:'drapixai_staging', migrationRole:'neondb_owner', runtimeRole:'drapixai_staging_api',
});

// Same branch, separate database, credentials and audit history. Operator
// commands for the original site must never select this service implicitly.
export const NEON_ISOLATED = Object.freeze({
  branchId: NEON_STAGING.branchId, database: 'drapixai_oci_93f05573', runtimeRole: 'drapixai_oci_93f05573_api',
});
export type StagingService = 'api-service' | 'isolated-api-service';
const pooled = NEON_STAGING.host.replace('.ap-', '-pooler.ap-');
export function isStagingEndpoint(value: string | undefined) {
  if (!value) return false;
  let host: string;
  try { host = decodeURIComponent(new URL(value).hostname).toLowerCase().replace(/\.$/, ''); }
  catch { throw new Error('DATABASE_URL_INVALID'); }
  return host === NEON_STAGING.host || host === pooled;
}

export function stagingService(env: NodeJS.ProcessEnv): StagingService | undefined {
  if (env.DRAPIXAI_NEON_INTEGRATION === '1') {
    // Validate the pin here too. An absent or unrelated URL must never fall
    // through to the ordinary application pool when integrations are enabled.
    normalizeNeonStagingUrl(env.DATABASE_URL, 'isolated-api-service');
    const switches = [env.DRAPIXAI_STRIPE_BILLING_ENABLED, env.DRAPIXAI_RAZORPAY_BILLING_ENABLED, env.DRAPIXAI_SHOPIFY_ENABLED];
    const origins = [env.DRAPIXAI_PUBLIC_API_BASE_URL, env.DRAPIXAI_WEB_BASE_URL];
    if (env.DRAPIXAI_REQUIRE_NEON_STAGING !== '0' || env.DRAPIXAI_API_ENVIRONMENT !== 'sandbox'
      || origins.some(origin => !origin || !/^https:\/\/[a-z0-9.-]+$/.test(origin))
      || env.DRAPIXAI_CORS_ORIGINS !== env.DRAPIXAI_WEB_BASE_URL
      || env.DRAPIXAI_METERED_API_ENABLED !== '0' || !['legacy-v1', 'public-v1'].includes(env.DRAPIXAI_TRIAL_VERSION || '')
      || env.AWS_REGION !== 'ap-south-1' || env.S3_ENDPOINT || env.DRAPIXAI_AWS_USE_WORKLOAD_IDENTITY !== '1'
      || env.DRAPIXAI_STAGING_S3_SESSION_FILE !== '/run/drapixai-aws/session.json'
      || env.DRAPIXAI_STRIPE_LIVE_MODE !== '0' || env.DRAPIXAI_TRYON_INTAKE_ENABLED !== '0'
      || env.DRAPIXAI_PUBLIC_ENROLLMENT_ENABLED !== '0' || env.DRAPIXAI_PUBLIC_REGISTRATION_ENABLED !== '0'
      || env.DRAPIXAI_SHOPIFY_AUTO_PREPARE !== '0' || env.DRAPIXAI_DISABLE_STAGING_MAIL !== '1'
      || env.DRAPIXAI_ALLOW_LOCAL_STORAGE_FALLBACK !== '0' || env.DRAPIXAI_S3_SERVER_SIDE_ENCRYPTION !== 'aws:kms'
      || !/^arn:aws:kms:ap-south-1:\d{12}:key\/(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|mrk-[0-9a-f]{32})$/.test(env.DRAPIXAI_S3_KMS_KEY_ID || '')
      || switches.some(value => value !== '0' && value !== '1')
      || (env.DRAPIXAI_STRIPE_BILLING_ENABLED === '1' && !env.DRAPIXAI_STRIPE_SECRET_KEY?.startsWith('sk_test_'))
      || (env.DRAPIXAI_RAZORPAY_BILLING_ENABLED === '1' && !/^rzp_test_[A-Za-z0-9]+$/.test(env.DRAPIXAI_RAZORPAY_KEY_ID || ''))
      || (env.DRAPIXAI_SHOPIFY_ENABLED === '1' && !/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(env.DRAPIXAI_SHOPIFY_DEV_STORE || ''))) {
      throw Error('ISOLATED_STAGING_SANDBOX_REQUIRED');
    }
    return 'isolated-api-service';
  }
  if (env.DRAPIXAI_REQUIRE_NEON_STAGING === '1') return 'api-service';
  if (!isStagingEndpoint(env.DATABASE_URL)) return;
  if (env.DRAPIXAI_API_ENVIRONMENT !== 'sandbox' || env.DRAPIXAI_RAZORPAY_BILLING_ENABLED !== '0' ||
      env.DRAPIXAI_STRIPE_BILLING_ENABLED !== '0' || env.DRAPIXAI_TRYON_INTAKE_ENABLED !== '0' ||
      env.DRAPIXAI_STRIPE_LIVE_MODE === '1') throw Error('ISOLATED_STAGING_SANDBOX_REQUIRED');
  return 'isolated-api-service';
}

export const normalizeNeonStagingUrl = (value: unknown, kind:'migration'|'runtime'|StagingService='migration') => {
  try {
    if (typeof value!=='string' || value.length>4096) throw new Error();
    const url=new URL(value.trim());
    const target = kind === 'isolated-api-service' ? NEON_ISOLATED : NEON_STAGING;
    const expectedHost=kind==='migration'?NEON_STAGING.host:pooled;
    const expectedRole=kind==='migration'?NEON_STAGING.migrationRole:target.runtimeRole;
    const keys=[...url.searchParams.keys()];
    const allowed=new Set(['sslmode','sslaccept','channel_binding','schema','connection_limit','connect_timeout','pool_timeout','socket_timeout','pgbouncer']);
    if (!['postgres:','postgresql:'].includes(url.protocol) || url.hostname!==expectedHost
      || (url.port && url.port!=='5432') || decodeURIComponent(url.username)!==expectedRole || !url.password
      || url.pathname!==`/${target.database}` || url.hash || new Set(keys).size!==keys.length
      || keys.some(key=>!allowed.has(key))
      || !['require','verify-ca','verify-full'].includes(url.searchParams.get('sslmode')||'')
      || (url.searchParams.has('sslaccept') && url.searchParams.get('sslaccept')!=='strict')
      || (url.searchParams.has('schema') && url.searchParams.get('schema')!=='public')) throw new Error();
    // Prisma's native Postgres connector uses sslaccept=strict to reject invalid
    // certificates. Do not depend on sslmode alone or claim channel-binding proof.
    url.search='';
    // A page load checks access while its dashboard reads are in flight.
    // Match the API's bounded runtime pool and keep operator tools single-connection.
    const connectionLimit = kind === 'api-service' || kind === 'isolated-api-service' ? '4' : '1';
    for (const [name,setting] of Object.entries({sslmode:'require',sslaccept:'strict',schema:'public',connection_limit:connectionLimit,connect_timeout:'15',pool_timeout:'10',socket_timeout:'20'})) url.searchParams.set(name,setting);
    if(kind!=='migration')url.searchParams.set('pgbouncer','true');
    return url.toString();
  } catch { throw new Error('NEON_STAGING_TARGET_OR_TLS_INVALID'); }
};
