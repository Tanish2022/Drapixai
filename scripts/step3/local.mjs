import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import { lstatSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { check, checkProfile, checkQuality, checkSafety, digest, families, profile,
  sha, writeNew, modes } from './core.mjs';
import { readPair } from './matrix.mjs';
import { external, repo, takeExecution, validWindow } from './bindings.mjs';
import { requirePrivateWindow } from './qualification-auth.mjs';

const random = () => randomBytes(32).toString('hex');
const maxImage = 10 * 1024 * 1024;
function host({config}) {
  check(process.platform==='linux' && process.getuid()!==0 && process.env.DRAPIXAI_ENV==='offline-evaluation'
    && process.env.DRAPIXAI_STEP3_IMAGE_SHA256===config.imageSha256,'PRIVATE_IMAGE');
  for(const dir of Object.values(config.paths)) {
    check(external(dir)===dir && lstatSync(dir).isDirectory(),'MODEL_PATH');
  }
  const scratch=lstatSync(config.paths.scratch);
  check(scratch.uid===process.getuid() && !(scratch.mode & 0o077),'OWNER_ONLY');
}
export function frame(item,capability) {
  const {person,garment,caseHash,photoType,profile:p,id}=item;
  check(Buffer.isBuffer(person) && Buffer.isBuffer(garment) && person.length<=maxImage && garment.length<=maxImage
    && sha('drapixai.step3.case.v1\n'+sha(person)+'\n'+sha(garment)+'\n')===caseHash,'CASE');
  checkProfile(p,profile(p.family,p.mode,p.seed));
  return {id,profile:p,caseHash,photoType,capability,
    person:person.toString('base64'),garment:garment.toString('base64')};
}
export function validateDelivery(r,item,matrix) {
  checkProfile(r,item.profile);
  check(r.id===item.id && r.store===item.store && r.caseHash===item.caseHash && r.photoType===item.photoType &&
    r.transientOnly===true && typeof r.completed==='boolean' && digest(r.outputSha256),'ROUTING');
  checkSafety(r);
  if(!r.completed){
    check(r.status==='withheld' && r.shown===false && !r.png && !r.resultId,'WITHHELD');
    return r;
  }
  check(r.status==='rendered','RENDER');
  checkQuality(r);
  if(matrix) {
    const bytes=Buffer.from(r.png,'base64');
    check(bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a' && sha(bytes)===r.outputSha256,'OUTPUT');
    delete r.png;
    return {...r,bytes};
  }
  check(!r.png,'TRANSIENT');
  return r;
}

// One supervisor, no network listener. Killing the owned process group also
// covers a child blocked inside CUDA when a deadline expires.
function bridge(plan,op,principals) {
  host(plan);
  const {config:c}=plan;
  const child=spawn('python3',['-I','-B',join(repo,'scripts/step3/offline_worker.py')],{
    cwd:repo, detached:true, stdio:['pipe','pipe','ignore'],
    env:{PATH:process.env.PATH, HOME:c.paths.scratch, TMPDIR:c.paths.scratch,
      U2NET_HOME:join(c.paths.support,'garment-preprocessing'), DRAPIXAI_OFFLINE_SCRATCH:c.paths.scratch,
      DRAPIXAI_ENV:'offline-evaluation', NODE_ENV:'test',DRAPIXAI_TRYON_INTAKE_ENABLED:'0',
      DRAPIXAI_DRAP_CPU_OVERLAP:'1',HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',
      DRAPIXAI_PRIVATE_QUALIFICATION_ENABLED:plan.task==='parity' &&
        process.env.DRAPIXAI_PRIVATE_QUALIFICATION_ENABLED==='1'?'1':'0',
      CUDA_VISIBLE_DEVICES:op==='execute'?'0':'-1',LC_ALL:'C',
      DRAPIXAI_STEP3_EXECUTE:op==='execute'?process.env.DRAPIXAI_STEP3_EXECUTE:''}
  });
  const lines=createInterface({input:child.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]();
  const exited=new Promise(resolve=>{
    child.once('error',()=>resolve(-1));
    child.once('exit',resolve);
  });
  let closed=false;
  function kill() {
    if(closed)return;
    closed=true;
    if(child.pid && child.exitCode===null) {
      try{process.kill(-child.pid,'SIGKILL');}catch(e){if(e.code!=='ESRCH')throw e;}
    }
  }
  child.stdin.on('error',kill);
  process.once('exit',kill);
  async function read() {
    const {done,value}=await lines.next();
    check(!done && value.length<24*1024*1024,'WORKER_EXIT');
    return JSON.parse(value);
  }
  function send(value) {
    check(!closed,'WORKER_EXIT');
    child.stdin.write(JSON.stringify(value)+'\n');
  }
  let last=Promise.resolve();
  function queued(fn,ms,signal) {
    const run=last.then(async()=>{
      signal?.throwIfAborted();
      validWindow(c);
      const timer=setTimeout(kill,ms);
      signal?.addEventListener('abort',kill,{once:true});
      try{return await fn();}
      catch(error){kill();throw error;}
      finally{clearTimeout(timer);signal?.removeEventListener('abort',kill);}
    });
    last=run.catch(()=>{});
    return run;
  }
  return {
    init:()=>queued(async()=>{
      send({op,task:plan.task,releaseCommit:plan.commit,packages:c.packages,paths:c.paths,principals});
      const hello=await read();
      check(op==='execute'?hello.ready===true:hello.verified===true,'WORKER_START');
    },660000),
    rpc:(body,signal)=>queued(async()=>{send(body);return read();},3000,signal),
    group:(jobs,onResult,signal)=>queued(async()=>{
      send({op:'run',jobs});
      for(let i=0;i<jobs.length;i++) onResult(await read());
      check((await read()).drained===true,'WORKER_DRAIN');
    },120000,signal),
    async close() {
      const timer=setTimeout(kill,4000);
      try {
        await last;
        if(!closed)child.stdin.end();
        const code=await exited;
        check(code===0,'WORKER_EXIT');
      }finally{clearTimeout(timer);process.off('exit',kill);kill();}
    }
  };
}

export async function preflight(plan) {
  const worker=bridge(plan,'preflight',{});
  try {await worker.init();}finally{await worker.close();}
}

// Separate process for approved paired measurements. No shared result vault,
// staging credentials, network client, or application billing dependencies.
export async function openQualificationWorker(plan) {
  takeExecution(plan,'staging');
  requirePrivateWindow(process.env,plan.config);
  await preflight(plan);
  requirePrivateWindow(process.env,plan.config);
  const capability=random(), store=random();
  const worker=bridge(plan,'execute',{[capability]:store,[random()]:random(),[random()]:random()});
  try {await worker.init();}
  catch(error){await worker.close().catch(()=>{});throw error;}
  return {
    close:worker.close,
    async render({row,person,profile:p,id,signal}) {
      requirePrivateWindow(process.env,plan.config);
      check(plan.pairs.includes(row) && p.family===row.family &&
        plan.scope.fineTunedPackageSha256[row.family+'-'+p.mode]===p.packageSha256 &&
        p.seed===parseInt(row.case_hash.slice(0,8),16),'SCOPE');
      const {garment}=readPair(plan.root,row);
      const item={id,store,person,garment,profile:p,caseHash:row.case_hash,photoType:row.photo_type};
      let delivery;
      await worker.group([frame(item,capability)],r=>{
        check(!delivery,'DUPLICATE_RESULT');
        delivery=validateDelivery(r,item,true);
      },signal);
      check(delivery?.completed,'WITHHELD');
      return delivery;
    }
  };
}

export async function open(plan,out) {
  takeExecution(plan,'local');
  await preflight(plan);
  const {task,config:c,root,pairs}=plan;
  const matrix=task==='matrix';
  const stores=matrix?[random(),random(),random()]:c.stores;
  const keys=new Map(stores.map(store=>[store,random()]));
  const worker=bridge(plan,'execute',Object.fromEntries([...keys].map(([store,key])=>[key,store])));
  const results=new Map();
  function input(p) {
    const row=pairs[families.indexOf(p.family)*50 + Math.floor(p.seed/6)%50];
    check(row.family===p.family,'CASE');
    return {...readPair(root,row),caseHash:row.case_hash,photoType:row.photo_type};
  }
  async function single(item) {
    let receipt;
    await worker.group([frame(item,keys.get(item.store))],r=>{
      receipt=validateDelivery(r,item,matrix);
    },item.signal);
    return receipt;
  }
  const media=join(out,'review-media');
  try {
    await worker.init();
    if(matrix) mkdirSync(media,{mode:0o700});
    else {
      // Warm every tier before the quiescent baseline. No warmup counts as a measurement.
      for(const mode of modes) {
        const p=profile('tops',mode,42);
        const r=await single({...input(p),profile:p,id:random(),store:stores[0]});
        check(r.completed,'WARMUP');
      }
    }
  }catch(error){await worker.close().catch(()=>{});throw error;}

  let pending=[];
  async function flush() {
    const group=pending;
    pending=[];
    try {
      check(group.length===4 && !results.size,'GROUP');
      const waiting=new Map(group.map(item=>[item.id,item]));
      const jobs=group.map(item=>frame({...item,...input(item.profile)},keys.get(item.store)));
      await worker.group(jobs,r=>{
        const item=waiting.get(r.id);
        check(item,'ROUTING');
        const pair=jobs.find(j=>j.id===item.id);
        validateDelivery(r,{...item,caseHash:pair.caseHash,photoType:pair.photoType},false);
        waiting.delete(item.id);
        if(r.completed){
          check(digest(r.resultId) && !results.has(r.resultId),'RESULT_ID');
          results.set(r.resultId,r.outputSha256);
        }
        item.resolve(r);
      },AbortSignal.any(group.map(item=>item.signal)));
    }catch(error){for(const item of group)item.reject(error);}
  }

  return {releaseCommit:plan.commit,imageSha256:c.imageSha256,privateQualification:true,
    liveBilling:false,synthetic:false,approvedManifestSha256:c.inputSha256,stores,
    async render(args) {
      const r=await single({...args,id:random(),store:stores[0]});
      if(r.completed)writeNew(join(media,r.outputSha256+'.png'),r.bytes);
      return r;
    },
    sample:signal=>worker.rpc({op:'sample'},signal),
    request:item=>new Promise((resolve,reject)=>{
      pending.push({...item,resolve,reject});
      if(pending.length===1)queueMicrotask(flush);
    }),
    async access({resultId:key,signal}) {
      check(results.has(key),'RESULT_ID');
      const access={};
      for(const [store,capability] of keys) {
        const answer=await worker.rpc({op:'access',capability,key},signal);
        check(answer.digest===null || answer.digest===results.get(key),'RESULT_READ');
        access[store]=answer.digest===null?'denied':'owner';
      }
      check((await worker.rpc({op:'discard',key},signal)).removed===true,'DISCARD');
      results.delete(key);
      return access;
    },
    close:()=>worker.close(),
  };
}
