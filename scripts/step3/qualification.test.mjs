import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomBytes, generateKeyPairSync } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { once } from 'node:events';
import { spawnSync } from 'node:child_process';
import { cells, garmentType, packages, profile, sha } from './core.mjs';
import { caseHash } from './matrix.mjs';
import { qualificationHandler } from './qualification.mjs';
import { checkReceipt } from './staging.mjs';

const sharp=createRequire(new URL('../../apps/api/package.json',import.meta.url))('sharp');
const origin='https://staging.drapixai.com';
const operator=()=> 'dpx_'+randomBytes(32).toString('base64url');
const png=rgb=>sharp(rgb,{raw:{width:1,height:1,channels:3}}).png().toBuffer();

async function fixture(family='tops',mode='standard') {
  const {privateKey:signer,publicKey}=generateKeyPairSync('ed25519');
  const keys={[mode]:operator()};
  const commit='c'.repeat(40);
  const person=await png(Buffer.from([8,4,2])),garment=await png(Buffer.from([1,2,3]));
  const row={person_sha256:sha(person),garment_sha256:sha(garment),family,photo_type:'flat-lay'};
  row.case_hash=caseHash(row);
  const pins=Object.fromEntries(cells.map(k=>[k,k===family+'-'+mode?packages[mode]:null]));
  const scope={stage:'private-staging',audiences:[],billing:[],fineTunedPackageSha256:pins};
  const config={schema:'drapixai.step3.v1',task:'parity',releaseCommit:commit,apiImageSha256:sha('api'),
    inputSha256:sha('mock'),imageSha256:sha('runner'),privateQualification:true,synthetic:false,
    liveBilling:false,publicIntake:false,publicRegistration:false,rightsCleared:true,unseen:true,
    packages,batchSize:1,approved:true,privateStaging:true,trafficApproved:true,nonBillable:true,
    blindReviewComplete:true,adultConsent:true,exclusiveDevice:true,offline:true,encryptedStorage:true,
    maxDeltaMs:200,expiresAt:new Date(Date.now()+90000).toISOString(),productIds:{[row.case_hash]:'tee'},
    receiptPublicKey:publicKey.export({type:'spki',format:'der'}).toString('base64url'),
    operatorKeySha256:{[mode]:sha(keys[mode])}};
  const env={DRAPIXAI_PRIVATE_QUALIFICATION_ENABLED:'1',DRAPIXAI_API_ENVIRONMENT:'sandbox',
    DRAPIXAI_ENV:'offline-evaluation',DRAPIXAI_STEP3_API_IMAGE_SHA256:config.apiImageSha256,
    DRAPIXAI_TRYON_INTAKE_ENABLED:'0',DRAPIXAI_PUBLIC_REGISTRATION_ENABLED:'0',DRAPIXAI_PUBLIC_ENROLLMENT_ENABLED:'0',
    DRAPIXAI_METERED_API_ENABLED:'0',DRAPIXAI_STRIPE_BILLING_ENABLED:'0',DRAPIXAI_STRIPE_LIVE_MODE:'0',
    DRAPIXAI_RAZORPAY_BILLING_ENABLED:'0'};
  const plan={scope,config,commit,pairs:[row],manifestSha256:config.inputSha256};
  const jobs=[],fault={};
  const rgb=Buffer.from([31,51,101]);
  async function render(job) {
    jobs.push(job.id);
    const bytes=await png(rgb);
    return {...job.profile,id:job.id,caseHash:row.case_hash,photoType:row.photo_type,
      safe:true,score:.97,candidates:1,warnings:[],croppedCorrectly:true,transientOnly:true,
      completed:true,billable:false,bytes,outputSha256:sha(bytes),rgbSha256:sha(rgb),...fault};
  }
  return {opts:{plan,env,render,signer,keys},person,garment,row,jobs,fault};
}

test('qualification is disabled at startup and rejects live, connected or unapproved configurations',async()=>{
  const {opts}=await fixture();
  for (const change of [{DRAPIXAI_PRIVATE_QUALIFICATION_ENABLED:undefined},
    {DRAPIXAI_PRIVATE_QUALIFICATION_ENABLED:'0'},{NODE_ENV:'production'},{DRAPIXAI_API_ENVIRONMENT:'live'},
    {DRAPIXAI_PUBLIC_REGISTRATION_ENABLED:'1'},{DRAPIXAI_TRYON_INTAKE_ENABLED:'1'},
    {DRAPIXAI_RAZORPAY_BILLING_ENABLED:'1'},{DRAPIXAI_METERED_API_ENABLED:'1'},
    {DRAPIXAI_STRIPE_BILLING_ENABLED:'1'},{DATABASE_URL:'forbidden'},{REDIS_URL:'forbidden'}])
    assert.throws(()=>qualificationHandler({...opts,env:{...opts.env,...change}}),/CLOSED/);
  const server=spawnSync(process.execPath,['scripts/step3/qualification-server.mjs'],
    {env:{DRAPIXAI_PRIVATE_QUALIFICATION_ENABLED:'0'},timeout:3000,encoding:'utf8'});
  assert.equal(server.status,1);
  assert.match(server.stderr,/unavailable/);
  assert.throws(()=>qualificationHandler({...opts,keys:{standard:operator()}}),/OPERATOR_KEY/);
  assert.throws(()=>qualificationHandler({...opts,signer:generateKeyPairSync('ed25519').privateKey}),/OPERATOR_KEY/);
  opts.plan.scope.fineTunedPackageSha256['tops-standard']=null;
  assert.throws(()=>qualificationHandler(opts),/NO_ENABLED_CELL/);
  opts.plan.scope.fineTunedPackageSha256['tops-standard']=packages.standard;
  opts.plan.scope.fineTunedPackageSha256['saree-standard']=packages.standard;
  assert.throws(()=>qualificationHandler(opts),/SDK_FAMILY_UNSUPPORTED/);
});

// Force every HTTP connection to loopback, even for requests with the wrong Host.
export async function local(t,family='tops',mode='standard') {
  const f=await fixture(family,mode);
  const server=qualificationHandler(f.opts).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  async function send(url,token,data,extra={}) {
    const headers={host:'staging-api.drapixai.com',...extra};
    if (token) headers.authorization='Bearer '+token;
    if (url.startsWith('/sdk/') && url!=='/sdk/storefront-token') headers.origin=origin;
    let body;
    if (Buffer.isBuffer(data)) body=data;
    else if (data) {
      const payload=data instanceof FormData?new Response(data):Response.json(data);
      headers['content-type']=payload.headers.get('content-type');
      body=Buffer.from(await payload.arrayBuffer());
    }
    const req=httpRequest({host:'127.0.0.1',port:server.address().port,path:url,
      headers,method:data?'POST':'GET',agent:false});
    req.end(body);
    const [res]=await once(req,'response');
    const chunks=[];
    for await(const chunk of res)chunks.push(chunk);
    const bytes=Buffer.concat(chunks);
    return {status:res.statusCode,headers:new Headers(res.headers),bytes,json:()=>JSON.parse(bytes.toString())};
  }
  async function session(sdk) {
    const challenge=randomBytes(32).toString('hex');
    const response=await send(sdk?'/sdk/storefront-token':'/v1/tokens',f.opts.keys[mode],
      {qualificationNonce:challenge,...(sdk?{channel:'web',productIds:['tee']}:{product_ids:['tee'],scopes:['api:tryon']})});
    assert.equal(response.status,200);
    const token=sdk?response.json().token:response.json().access_token;
    const queueNonce=sha(challenge);
    if(sdk){
      const validated=await send('/sdk/validate',token,{productId:'tee',garmentType:garmentType(family)});
      assert.equal(validated.json().subscriptionQuality,mode);
      assert.equal(validated.json().garmentType,garmentType(family));
      assert.equal((await send('/sdk/queue',token,{productId:'tee',queueNonce})).json().ready,true);
    }
    const submit=(patch={},person=f.person)=>{
      const form=new FormData();
      for(const [k,v] of Object.entries({productId:'tee',garment_type:garmentType(family),quality:mode,
        privacy_policy_version:'2026-10-18',shopper_consent:'true',...(sdk?{queueNonce}:{}),...patch})) form.set(k,v);
      form.set('person_image',new Blob([person],{type:'image/png'}),'fixture.png');
      return send(sdk?'/sdk/tryon':'/v1/tryons',token,form,
        {'x-drapixai-eligibility':'adult',...(sdk?{}:{'idempotency-key':challenge})});
    };
    return {challenge,token,submit};
  }
  return {...f,send,session};
}

for (const [family,mode] of [['tops','standard'],['one-piece','standard'],['one-piece','hd']])
test(family+' '+mode+' signs matching PNG and RGB, with idempotent, non-billable SDK delivery',async t=>{
  const {opts:{plan},person,garment,row,jobs,send,session}=await local(t,family,mode);
  assert.equal((await send('/health')).headers.get('x-drapixai-private-parity'),
    plan.commit+':'+plan.config.apiImageSha256+':sandbox:nonbillable:receipt-v1');
  const data={person,garment,caseHash:row.case_hash,photoType:row.photo_type,
    profile:profile(family,mode,parseInt(row.case_hash.slice(0,8),16))};
  const a=await session(false), b=await session(true);
  const direct=await a.submit(), sdk=await b.submit();
  assert.equal(direct.status,200);
  assert.equal(sdk.status,200);
  const verify=(res,path,challenge)=>checkReceipt(res,{...data,challenge},path,plan);
  const x=verify(direct,'direct',a.challenge),y=verify(sdk,'sdk',b.challenge);
  assert.deepEqual(direct.bytes,sdk.bytes);
  assert.equal(sha(await sharp(direct.bytes).raw().toBuffer()),y.rgbSha256);
  assert.equal(x.rgbSha256,y.rgbSha256);
  assert.notEqual(x.requestId,y.requestId);
  assert.equal(x.billable,false);
  assert.equal(y.billable,false);
  const resultId=Number(sdk.headers.get('x-drapixai-tryon-result-id'));
  const proof=sha(sdk.headers.get('x-drapixai-delivery-nonce')+':'+y.outputSha256);
  assert.equal((await send('/sdk/delivery',b.token,{resultId,proof:sha('wrong')})).status,403);
  for(let i=0;i<2;i++)assert.equal((await send('/sdk/delivery',b.token,{resultId,proof})).status,204);
  assert.equal((await a.submit()).status,403);
  assert.equal((await b.submit()).status,403);
  assert.equal(jobs.length,2);
  assert.throws(()=>verify(sdk,'sdk',a.challenge),/BINDING/);
  assert.throws(()=>verify(sdk,'direct',b.challenge),/RECEIPT/);
  for(const change of [undefined,Buffer.from(JSON.stringify({...y,score:1})).toString('base64url')]){
    const headers=new Headers(sdk.headers);
    if (change) headers.set('x-drapixai-qualification-receipt',change);
    else headers.delete('x-drapixai-qualification-signature');
    assert.throws(()=>verify({...sdk,headers},'sdk',b.challenge),/SIGNATURE/);
  }
});

test('one-piece approval cannot authorize draped SKUs, another family or a disabled mode',async t=>{
  const {opts,send,session,jobs}=await local(t,'one-piece');
  const direct=await local(t,'one-piece');
  const token=(await send('/sdk/storefront-token',opts.keys.standard,
    {productIds:['tee'],channel:'web',qualificationNonce:sha('sku')})).json().token;
  for (const type of [undefined,'upper','lower','saree'])
    assert.equal((await send('/sdk/validate',token,{productId:'tee',garmentType:type})).status,403);
  for (const value of ['sari','saree','dupatta','shawl','multi-wrap','multi_wrap','draped']) {
    const {opts:bad,row}=await fixture('one-piece');
    bad.plan.config.productIds[row.case_hash]='sku-'+value+'-01';
    assert.throws(()=>qualificationHandler(bad),/APPROVED_SKUS/);
    assert.throws(()=>garmentType(value),/GARMENT_FAMILY/);
    for(const submit of [()=>session(true),()=>direct.session(false)]) {
      assert.equal((await (await submit()).submit({garment_category:value})).status,403);
      assert.equal((await (await submit()).submit({garment_type:value})).status,403);
    }
  }
  for(const patch of [{garment_type:'upper'},{garment_type:'lower'},{quality:'hd'}])
    assert.equal((await (await session(true)).submit(patch)).status,403);
  assert.equal(jobs.length,0);
  assert.equal(direct.jobs.length,0);
  assert.equal((await (await session(true)).submit({garment_category:'dress'})).status,200);
});

test('private sessions refuse wrong identities, closed tiers, mismatched inputs and flag withdrawal before render',async t=>{
  const {opts,send,session,jobs,garment}=await local(t);
  const body={productIds:['tee'],channel:'web',qualificationNonce:sha('nonce')};
  for(const [key,request,headers] of [[operator(),body,{}],[opts.keys.standard,{...body,productIds:['other']},{}],
    [opts.keys.standard,body,{origin}],[opts.keys.standard,body,{host:'invalid.example'}]])
    assert.equal((await send('/sdk/storefront-token',key,request,headers)).status,403);
  for(const patch of [{quality:'hd'},{garment_type:'lower'},{garment_type:'one-piece'},
    {productId:'other'},{shopper_consent:'false'},{billable:'false'},{queueNonce:sha('other')}]){
    assert.equal((await (await session(true)).submit(patch)).status,403);
  }
  assert.equal((await (await session(false)).submit({},garment)).status,403);
  const active=await session(true);
  opts.env.DRAPIXAI_PRIVATE_QUALIFICATION_ENABLED='0';
  assert.equal((await active.submit()).status,503);
  assert.equal((await send('/health')).headers.has('x-drapixai-private-parity'),false);
  assert.equal(jobs.length,0);
});

test('unsafe output, package substitution, low quality and pixel drift never receive receipts',async t=>{
  const {session,fault}=await local(t);
  for(const change of [{safe:false},{billable:true},{score:.94},{packageSha256:packages.hd},{rgbSha256:sha('bad')},
    {croppedCorrectly:false},{warnings:['warning']},{batchSize:3}]){
    Object.assign(fault,change);
    const response=await (await session(false)).submit();
    assert.equal(response.status,503);
    assert.equal(response.bytes.length,0);
    assert.equal(response.headers.has('x-drapixai-qualification-receipt'),false);
    delete fault[Object.keys(change)[0]];
  }
});
