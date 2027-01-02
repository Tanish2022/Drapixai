import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { tmpdir } from 'node:os';
import { registrationClosed } from '../lib/edge-control';
import ts from 'typescript';
import { getSmtpTransportOptions } from '../services/emailer';

// Execute the actual route handlers with synthetic dependency adapters. This
// covers response behavior, not Express middleware, PostgreSQL or SMTP delivery.
export const verifyEmailFailureRoutes = async () => {
  const user = {id:42,email:'current@example.invalid',role:'brand_admin'};
  const routes = new Map<string, (...args: any[]) => Promise<unknown>>();
  let existing = false;
  let lookups = 0;
  const pending: Array<() => Promise<unknown>> = [];
  let keyKind = 'manual';
  let issued = 0;
  let deliveries: Array<{sent:boolean;skipped:boolean;error?:string;logError?:string}> = [];
  const env: NodeJS.ProcessEnv = {NODE_ENV:'production',SMTP_HOST:'smtp.example.invalid'};
  const router = {
    use: () => router,
    get: () => router,
    post: (route: string, ...handlers: any[]) => { routes.set(route, handlers[handlers.length-1]); return router; },
  };
  const loadRoute = (name: string) => {
    const source = fs.readFileSync(path.resolve(__dirname, `../routes/${name}.ts`), 'utf8');
    const module = {exports:{}};
    const verification = {
      normalizeEmail:(value:string)=>value.trim().toLowerCase(),
      generateDecoyOtp:async()=>'654321',
      issueVerificationCode:async()=>{issued++; return {code:'synthetic-code'};},
    };
    const adapters: Record<string, unknown> = {
      express:{Router:()=>router}, crypto:{},
      '../services/catalog-feed-worker':{queueFeedImport:()=>assert.fail('Unexpected feed import during email test')},
      '@prisma/client':{Prisma:{}},
      '../lib/prisma':{prisma:{user:{findUnique:async ({where}:any)=>{lookups++;return where.id || existing ? user : null;}}}},
      // The account handler now calls the merchant limiter after resolving the
      // session. Forward that callback so these fixtures exercise the real handler.
      '../lib/rate-limit':{createRateLimitMiddleware:()=>(
        _req: unknown, _res: unknown, next: () => unknown,
      )=>next()},
      '../lib/edge-control':{registrationClosed:()=>registrationClosed(env)},
      '../lib/verification':verification,
      '../services/emailer':{
        assertSmtpConfiguration:()=>getSmtpTransportOptions(env),
        sendOtpEmail:async()=>{const result=deliveries.shift();assert.ok(result,'Missing synthetic send result');return result;},
      },
      '../lib/admin-mfa':{requiresAdminMfa:(email:string,role:string)=>role==='system_admin'||email===env.DRAPIXAI_ADMIN_EMAIL},
      '../lib/api-key-auth':{resolveActiveApiKey:async()=>({userId:user.id,kind:keyKind})},
      '../lib/authorization':{hasPermission:()=>true},
      '../lib/password-hash':{isPasswordHashBusy:()=>false},
    };
    const requireAdapter = (id:string) => {
      if (id in adapters) return adapters[id];
      if (id.startsWith('../lib/')) return {};
      throw new Error('UNEXPECTED_ROUTE_TEST_IMPORT');
    };
    vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText,
      {module,exports:module.exports,require:requireAdapter,process:{env},Buffer,console,URL,
        setImmediate:(task:()=>Promise<unknown>)=>pending.push(task)}, {filename:`synthetic-${name}.js`});
  };
  loadRoute('auth'); loadRoute('account');
  const call = async (route:string,body:any) => {
    let status=200,payload:any;
    const response:any={status:(code:number)=>{status=code;return response;},json:(value:any)=>{payload=value;return response;},setHeader:()=>{}};
    await routes.get(route)!({path:route,body,headers:{authorization:'synthetic-key'}},response,
      (err: unknown) => { throw err; });
    assert.notEqual(payload, undefined, 'Missing response from ' + route);
    return {status,body:JSON.parse(JSON.stringify(payload))};
  };
  const generic = {status:200,body:{ok:true}};
  assert.deepEqual(await call('/register/request-otp',{email:'closed@example.invalid'}),generic);
  assert.equal(pending.length,0);
  assert.equal((await call('/register',{})).status,403);
  env.DRAPIXAI_PUBLIC_REGISTRATION_ENABLED = '1';
  const control = fs.mkdtempSync(path.join(tmpdir(), 'email-waitlist-'));
  try {
    env.DRAPIXAI_EDGE_CONTROL_DIR = control;
    fs.writeFileSync(path.join(control, 'mode'), 'waitlist\n');
    assert.deepEqual(await call('/register/request-otp',{email:'waiting@example.invalid'}),generic);
    assert.equal((await call('/register',{})).status,403);
    assert.deepEqual({pending:pending.length,lookups,issued},{pending:0,lookups:0,issued:0});
    console.log('PASS waitlist overrides signup without user lookup, code issuance or queued mail');
  } finally {
    delete env.DRAPIXAI_EDGE_CONTROL_DIR;
    fs.rmSync(control,{recursive:true,force:true});
  }
  // Control the event loop instead of comparing noisy wall-clock durations.
  for (const host of ['smtp.example.invalid', '']) {
    env.SMTP_HOST = host;
    for (const registered of [true, false]) {
      existing = registered;
      deliveries = [host ? {sent:true,skipped:false,logError:'EMAIL_LOG_WRITE_FAILED'} : {sent:false,skipped:true}];
      const before = {lookups, issued};
      const result = await call('/register/request-otp', {email:registered ? user.email : 'new@example.invalid'});
      assert.deepEqual(result, generic);
      assert.deepEqual({lookups, issued}, before, 'Response must precede even the account lookup');
      assert.equal(pending.length, 1);
      await pending.shift()!();
      assert.equal(lookups, before.lookups + 1);
      assert.equal(issued, before.issued + Number(!registered));
      assert.equal(deliveries.length, Number(registered));
    }
  }
  env.SMTP_HOST = 'smtp.example.invalid';
  deliveries=[{sent:false,skipped:false,error:'EAUTH'}];
  assert.deepEqual(await call('/register/request-otp',{email:'new@example.invalid'}),generic);
  await pending.shift()!();
  assert.equal(deliveries.length, 0);
  console.log('PASS signup returns identical production responses before lookup, skips existing accounts and hides mail failures');
  const beforeManual = issued;
  assert.equal((await call('/email/request-change',{newEmail:'new@example.invalid'})).status,401);
  assert.equal(issued,beforeManual);
  keyKind = 'dashboard';
  deliveries=[{sent:true,skipped:false},{sent:false,skipped:false,error:'ETIMEDOUT'}];
  assert.deepEqual(await call('/email/request-change',{newEmail:'new@example.invalid'}),{status:503,body:{error:'EMAIL_DELIVERY_UNAVAILABLE'}});
  deliveries=[{sent:false,skipped:false,error:'EAUTH'},{sent:true,skipped:false}];
  assert.equal((await call('/email/request-change',{newEmail:'new@example.invalid'})).status,503);
  deliveries=[{sent:true,skipped:false},{sent:true,skipped:false}];
  assert.equal((await call('/email/request-change',{newEmail:'new@example.invalid'})).status,200);
  const reset = () => call('/password-reset/request-otp', {email:user.email});
  const deferredReset = async () => {
    const before = {lookups, issued, deliveries: deliveries.length};
    assert.deepEqual(await reset(), generic);
    assert.deepEqual({lookups, issued, deliveries: deliveries.length}, before);
    assert.equal(pending.length, 1);
    await pending.shift()!();
    assert.equal(lookups, before.lookups + 1);
  };
  for (const host of ['smtp.example.invalid', '']) {
    env.SMTP_HOST = host;
    for (const registered of [true, false]) {
      existing = registered;
      deliveries = [{sent:false,skipped:false,error:'EAUTH'}];
      const before = issued;
      await deferredReset();
      assert.equal(issued, before + Number(registered));
      assert.equal(deliveries.length, Number(!registered));
    }
  }
  console.log('PASS recovery responds before lookup, hashing or mail for known and unknown accounts');
  env.NODE_ENV='development';delete env.SMTP_HOST;
  deliveries=[{sent:false,skipped:true}];
  const local=await call('/register/request-otp',{email:'new@example.invalid'});
  assert.equal(local.status,200);assert.equal(local.body.debugOtp,'synthetic-code');
  existing = true;
  assert.equal((await call('/register/request-otp',{email:user.email})).body.debugOtp, '654321');
  deliveries = [{sent:false,skipped:true}];
  assert.equal((await reset()).body.debugOtp, 'synthetic-code', 'Keep local merchant fixture behavior');
  const issuedBeforeOperatorRequests = issued;
  user.role = 'system_admin';
  assert.deepEqual(await reset(), generic);
  user.role = 'brand_admin';
  env.DRAPIXAI_ADMIN_EMAIL = user.email;
  assert.deepEqual(await reset(), generic);
  delete env.DRAPIXAI_ADMIN_EMAIL;
  env.DRAPIXAI_ADMIN_USER_ID = String(user.id);
  env.SMTP_HOST = 'smtp.example.invalid';
  await deferredReset(); // Incomplete SMTP must preserve a pending operator code.
  env.SMTP_USER = 'test';
  env.SMTP_PASS = 'fixture-only';
  env.DRAPIXAI_DISABLE_STAGING_MAIL = '1';
  await deferredReset(); // Disabled mail must also preserve that code.
  assert.equal(issued, issuedBeforeOperatorRequests);
  delete env.DRAPIXAI_DISABLE_STAGING_MAIL;
  for (const mode of ['development','production']) {
    env.NODE_ENV = mode;
    deliveries = [{sent:true,skipped:false}];
    await deferredReset();
    assert.equal(deliveries.length, 0);
  }
  assert.equal(issued, issuedBeforeOperatorRequests + 2);
  console.log('PASS operator password recovery requires configured mail and never returns an OTP to the caller');
  console.log('PASS email change reports send failures, recovery remains generic and local debug behavior is preserved');
};
