import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { signatureInput } from './qualification-auth.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { authorize, external, repo, validWindow } from './bindings.mjs';
import { packages, profile, sha } from './core.mjs';
import { frame, validateDelivery, open as local } from './local.mjs';
import { checkReceipt, http, sessionState, open as staging } from './staging.mjs';

const commit='c'.repeat(40);
const scope=JSON.parse(readFileSync(join(repo,'deploy/release/launch-scope.json')));
const base={schema:'drapixai.step3.v1',task:'burst',imageSha256:sha('image'),releaseCommit:commit,
  inputSha256:sha('manifest'),liveBilling:false,publicIntake:false,synthetic:false,publicRegistration:false,
  approved:true,privateQualification:true,rightsCleared:true,unseen:true,batchSize:1,packages,
  blindReviewComplete:true,exclusiveDevice:true,offline:true,encryptedStorage:true,
  stores:['one','two','three'].map(sha),expiresAt:'2099-01-01T00:00:00Z',
  paths:{standard:repo,hd:repo,support:repo,scratch:repo}};
const person=Buffer.from('a'), garment=Buffer.from('b'), png=Buffer.from('89504e470d0a1a0a','hex');
const item={person,garment,caseHash:sha('drapixai.step3.case.v1\n'+sha(person)+'\n'+sha(garment)+'\n'),
  photoType:'model',profile:profile('one-piece','hd',71),id:sha('request'),store:sha('store')};
const result={...item.profile,caseHash:item.caseHash,photoType:item.photoType,id:item.id,store:item.store,
  outputSha256:sha(png),safe:true,score:.95,candidates:1,warnings:[],croppedCorrectly:true,
  status:'rendered',completed:true,transientOnly:true};
test('private authorization binds the release, scope, rights, hardware and frozen inputs',()=>{
  const authorizeJob=config=>authorize({task:'burst',commit,inputHash:base.inputSha256,config,scope});
  assert.equal(authorizeJob(base),base);
  for(const delta of [{approved:false},{liveBilling:true},{publicIntake:true},{synthetic:true},
    {releaseCommit:'a'.repeat(40)},{inputSha256:sha('wrong')},{rightsCleared:false},{exclusiveDevice:false},
    {batchSize:2},{packages:{...packages,hd:packages.standard}},{expiresAt:'2001-01-01'},
    {unseen:false},{blindReviewComplete:false},{stores:[base.stores[0],...base.stores.slice(0,2)]}])
    assert.throws(()=>authorizeJob({...base,...delta}),/STEP3/);
  assert.throws(()=>validWindow({...base,expiresAt:'invalid'}),/EXPIRED/);
  assert.throws(()=>external(repo),/EXTERNAL/);
  assert.throws(()=>authorize({task:'parity',scope,commit,inputHash:base.inputSha256,config:{
    ...base,task:'parity',privateStaging:true,trafficApproved:true,apiImageSha256:sha('api')}}),/NO_ENABLED_CELL/);
});
test('native frames and deliveries bind the real bytes, ticket, mode, profile and safety',()=>{
  assert.equal(frame(item,'principal').person,person.toString('base64'));
  assert.throws(()=>frame({...item,person:garment},'principal'),/CASE/);
  const media={...result,png:png.toString('base64')};
  assert.deepEqual(validateDelivery({...media},item,true).bytes,png);
  for(const patch of [{id:sha('other')},{store:sha('other')},{outputSha256:sha('tampered')},
    {batchSize:2},{dtype:'fp16'},{mode:'standard'},{safe:false},{score:.94},{photoType:'flat-lay'},
    {croppedCorrectly:false},{completed:false}])
    assert.throws(()=>validateDelivery({...media,...patch},item,true),/STEP3/);
  assert.throws(()=>validateDelivery(media,item,false),/TRANSIENT/);
});
test('no direct execution with a hand-built plan or implicit network transport',async()=>{
  for(const open of [local,staging])await assert.rejects(open({config:base,commit,scope}),/EXECUTION_LOCK/);
  await assert.rejects(http('/health'),/HTTP_TRANSPORT/);
});
test('no redirect or live HTTP and no credential on the health probes',async()=>{
  let calls=0;
  const transport=async(url,options)=>{
    calls++;
    assert.equal(url,'https://staging-api.drapixai.com/health');
    assert.equal(options.redirect,'error');
    assert.equal(options.headers.authorization,undefined);
    const response=Response.json({status:'ok'});
    Object.defineProperty(response,'url',{value:url});
    return response;
  };
  assert.equal((await http('/health',{},transport)).body.status,'ok');
  for(const path of ['/ready','//other.invalid','/health?secret','https://example.invalid/'])
    await assert.rejects(http(path,{},transport),/STAGING_ORIGIN/);
  await assert.rejects(http('/health',{authorization:'unused'},transport),/HTTP_METHOD/);
  await assert.rejects(http('/health',{},async()=>({redirected:true})),/STAGING_HTTP/);
  assert.equal(calls,1);
  assert.throws(()=>sessionState({origins:[],cookies:[{secure:true,domain:'.drapixai.com',expires:-1}]}),/SESSION/);
});
test('staging parity cannot rely on stock headers or substituted or billable receipts',()=>{
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const plan={commit,config:{apiImageSha256:sha('api'),productIds:{[item.caseHash]:'product'},
    receiptPublicKey:publicKey.export({type:'spki',format:'der'}).toString('base64url')}};
  const challenge=sha('request-nonce');
  const r={...result,environment:'sandbox',path:'direct',cacheHit:false,preDisclosure:true,
    run:sha(JSON.stringify(plan.config)),challenge,
    requestId:item.id,productId:'product',imageSha256:plan.config.apiImageSha256,releaseCommit:commit,
    billable:false,personSha256:sha(person),garmentSha256:sha(garment),rgbSha256:sha('rgb')};
  const inspect=changes=>{
    const raw=Buffer.from(JSON.stringify({...r,...changes})).toString('base64url');
    return checkReceipt({bytes:png,headers:new Headers({'content-type':'image/png',
      ...(changes?{'x-drapixai-qualification-receipt':raw,
        'x-drapixai-qualification-signature':sign(null,signatureInput(raw),privateKey).toString('base64url')}:{})})},
      {...item,challenge},'direct',plan);
  };
  assert.deepEqual(inspect({}),r);
  for(const delta of [null,{billable:true},{cacheHit:true},{environment:'live'},{path:'sdk'},
    {productId:'other'},{releaseCommit:'other'},{outputSha256:sha('other')},{personSha256:sha(garment)},
    {preDisclosure:false},{seed:1},{batchSize:4},{challenge:sha('replay')},{run:sha('different run')}])
    assert.throws(()=>inspect(delta),/STEP3/);
});
test('offline worker sensor, FIFO and tenant controls use mock data only',()=>{
  const proc=spawnSync(process.env.DRAPIXAI_PYTHON || (process.platform==='win32'?'python':'python3'),
    ['-I','-B','scripts/step3/offline_worker_test.py'],{encoding:'utf8',timeout:15000});
  assert.equal(proc.status,0,proc.stderr);
});
test('CLI never imports a supplied module or combines preflight and execution',()=>{
  for(const args of [['matrix','--execute','--dry-run'],['speed','--execute','--preflight'],
    ['matrix','--dry-run','--adapter','untrusted'],['burst','--execute','--adapter','local']]){
    const proc=spawnSync(process.execPath,['scripts/step3/cli.mjs',...args],{encoding:'utf8'});
    assert.equal(proc.status,1);
    assert.match(proc.stderr,/STEP3_/);
  }
});
