import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cells, check, digest, inside, packages, readLocal, sha } from './core.mjs';
import { loadPairs } from './matrix.mjs';
import { loadPlan } from './speed.mjs';

export const repo = realpathSync(fileURLToPath(new URL('../../', import.meta.url)));
const approvedPlans = new WeakSet();
export const kindFor = task => ['matrix','burst','soak'].includes(task) ? 'local' : 'staging';
export function external(path) {
  check(typeof path==='string' && isAbsolute(path) && !lstatSync(path).isSymbolicLink(), 'EXTERNAL_PATH_REQUIRED');
  const canonical = realpathSync(path);
  for (const name of [resolve(path),canonical]) {
    check(!inside(repo,name) && !name.split(/[\\/]/).some(v=>
      /^(?:launch-evidence|\.git|onedrive(?: - .*)?)$/i.test(v)),'EXTERNAL_PATH_REQUIRED');
  }
  return canonical;
}
export function privateFile(path) {
  const file=external(path);
  for(const item of [file,dirname(file)]) {
    const s=lstatSync(item);
    check(process.platform!=='win32' && s.uid===process.getuid() && !(s.mode & 0o077),'OWNER_ONLY');
  }
  return readLocal(dirname(file),basename(file),4*1024*1024);
}

// The approval digest is supplied independently by the operator. It is not
// computed from the local config and then treated as automated clearance.
export function authorize({task,commit,scope,inputHash,config:c,now=Date.now()}) {
  check(c?.schema==='drapixai.step3.v1' && c.task===task && c.releaseCommit===commit &&
    c.privateQualification===true && c.synthetic===false && c.liveBilling===false &&
    c.publicIntake===false && c.publicRegistration===false && digest(c.imageSha256) &&
    digest(inputHash) && c.inputSha256===inputHash && c.approved===true &&
    typeof c.expiresAt==='string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{3})?Z$/.test(c.expiresAt) &&
    Date.parse(c.expiresAt)>now,'APPROVAL');
  check(scope.stage==='private-staging' && scope.billing.length===0 && scope.audiences.length===0,'PRIVATE_SCOPE');
  if(task!=='speed') {
    check(c.rightsCleared===true && c.unseen===true && c.batchSize===1 &&
      Object.entries(packages).every(([tier,pin])=>c.packages?.[tier]===pin),'QUALIFICATION');
  }
  if(kindFor(task)==='local') {
    check(c.exclusiveDevice===true && c.offline===true && c.encryptedStorage===true &&
      ['standard','hd','support','scratch'].every(k=>isAbsolute(c.paths?.[k]||'')),'OFFLINE');
    if(task!=='matrix') check(c.blindReviewComplete===true && c.stores?.length===3 && Array.isArray(c.stores) &&
      c.stores.every(digest) && new Set(c.stores).size===3,'STORES');
  } else {
    check(c.privateStaging===true && c.trafficApproved===true && digest(c.apiImageSha256),'STAGING');
    if(task==='parity') {
      const pins=scope.fineTunedPackageSha256;
      check(cells.every(k=>pins[k]===null || pins[k]===packages[k.endsWith('-hd')?'hd':'standard'])
        && cells.some(k=>pins[k]),'NO_ENABLED_CELL');
      check(c.blindReviewComplete===true && c.adultConsent===true && c.nonBillable===true &&
        Number.isFinite(c.maxDeltaMs) && c.maxDeltaMs>=0 && c.maxDeltaMs<12000,'MATRIX_PENDING');
    }
  }
  return c;
}
export function validWindow(config, minMs=0) {
  check(Date.now()+minMs<Date.parse(config.expiresAt),'EXPIRED');
}
export function planBinding({task,commit,scope,root,adapter}) {
  const env=process.env;
  check(adapter===kindFor(task) && root,'ADAPTER_TASK');
  check(['PUBLIC_REGISTRATION_ENABLED','PUBLIC_ENROLLMENT_ENABLED','TRYON_INTAKE_ENABLED',
    'RAZORPAY_BILLING_ENABLED','STRIPE_BILLING_ENABLED'].every(k=>(env['DRAPIXAI_'+k]??'0')==='0') &&
    !env.DATABASE_URL && !env.DIRECT_URL && !env.NODE_TLS_REJECT_UNAUTHORIZED,'UNSAFE_ENVIRONMENT');
  const bytes=privateFile(env.DRAPIXAI_STEP3_PROFILE);
  check(sha(bytes)===env.DRAPIXAI_STEP3_APPROVAL_SHA256,'UNPINNED_PROFILE');
  const data = task==='speed' ? {plan:loadPlan(root)} : loadPairs(root);
  const inputHash=data.manifestSha256 ?? sha(readLocal(root,'route-speed-192.csv'));
  const config=authorize({task,commit,scope,inputHash,config:JSON.parse(bytes)});
  if(task!=='speed') check(data.pairs.every(p=>p.valid_through==='perpetual' ||
    Date.parse(p.valid_through+'T23:59:59.999Z')>=Date.parse(config.expiresAt)),'RIGHTS_WINDOW');
  validWindow(config,task==='soak'?48*3600000:task==='speed'?3840*5000:0);
  const plan={task,commit,root,scope,config,...data};
  function freeze(value) {
    if(!value || typeof value!=='object')return;
    for(const child of Object.values(value))freeze(child);
    Object.freeze(value);
  }
  freeze(plan);
  approvedPlans.add(plan);
  return plan;
}
// A caller cannot substitute a hand-built object or reuse a preflight plan.
export function takeExecution(plan,adapter) {
  check(approvedPlans.delete(plan) && kindFor(plan.task)===adapter &&
    process.env.DRAPIXAI_STEP3_EXECUTE===plan.task+'@'+plan.commit,'EXECUTION_LOCK');
  validWindow(plan.config);
}
export function destination(path,root,resume) {
  check(typeof path==='string' && isAbsolute(path) && /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(basename(path)) &&
    !/^launch-evidence$/i.test(basename(path)), 'EXTERNAL_PATH_REQUIRED');
  const parent=external(dirname(path));
  const out=join(parent,basename(path));
  check(!inside(repo,out) && !inside(root,out) && !inside(out,root),'EXTERNAL_PATH_REQUIRED');
  for(const dir of resume?[parent,external(out)]:[parent]) {
    const s=lstatSync(dir);
    check(s.isDirectory() && process.platform!=='win32' && s.uid===process.getuid() &&
      !(s.mode&0o077),'OWNER_ONLY');
  }
  if(resume) {
    check(external(out)===out,'RESUME_PATH');
    readLocal(out,'progress.jsonl',8*1024*1024);
  }
  return out;
}
