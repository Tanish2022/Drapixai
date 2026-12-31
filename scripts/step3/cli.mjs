import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repo, external, planBinding, destination, kindFor } from './bindings.mjs';
import { parseArgs } from 'node:util';
import { cells, check, checkCommit, digest, jsonLine, writeNew } from './core.mjs';
import { runMatrix, loadPairs } from './matrix.mjs';
import { runParity } from './parity.mjs';
import { runBurst, runSoak, soakMs } from './capacity.mjs';
import { loadPlan, runSpeed, routePlan } from './speed.mjs';

const git = (...args) => execFileSync('git',['--no-optional-locks',...args],
  {cwd:repo,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const runners = new Map(Object.entries({matrix:runMatrix,burst:runBurst,soak:runSoak,parity:runParity,speed:runSpeed}));

async function main() {
  const {values:v,positionals} = parseArgs({allowPositionals:true,options:{
    'dry-run':{type:'boolean'},execute:{type:'boolean'},adapter:{type:'string'},inputs:{type:'string'},
    out:{type:'string'},resume:{type:'boolean'},preflight:{type:'boolean'},
  }});
  const [task] = positionals;
  check(positionals.length===1 && runners.has(task) && [v.execute,v.preflight,v['dry-run']].filter(Boolean).length===1 &&
    (!v.resume || (task==='soak' && v.execute)), 'USAGE');
  const commit = git('rev-parse','HEAD');
  checkCommit(commit);
  const scope = JSON.parse(readFileSync(join(repo,'deploy/release/launch-scope.json'),'utf8'));
  const root = v.inputs && external(v.inputs);
  if (v['dry-run']) {
    check(!v.adapter && !v.out,'DRY_RUN_OPTIONS');
    const plan = {matrix:{pairs:150,cells:6,attempts:300},burst:{stores:3,groups:100,clients:4,minCompleted:398},
      soak:{hours:soakMs/3600000,checkpointMinutes:10},parity:{enabled:cells.filter(c=>scope.fineTunedPackageSha256[c])},
      speed:{groups:routePlan().length,visits:3840,minimumSpacingMs:5000}};
    if(root) {
      if(task==='speed') loadPlan(root);
      else loadPairs(root);
    }
    console.log(JSON.stringify({dryRun:true,task,commit,adapter:kindFor(task),workerBatch:1,...plan[task],inputsChecked:!!root}));
    return;
  }
  check(!git('status','--porcelain','--untracked-files=normal') && v.adapter && root &&
    (v.preflight?v.out===undefined:!!v.out),'CLEAN_COMMIT_AND_ADAPTER_REQUIRED');
  const plan=planBinding({task,commit,scope,root,adapter:v.adapter});
  const host=v.adapter==='local'?await import('./local.mjs'):await import('./staging.mjs');
  if(v.preflight) {
    await host.preflight(plan);
    console.log(JSON.stringify({preflight:'offline',task,commit,network:false,inference:false}));
    return;
  }
  check(process.env.DRAPIXAI_STEP3_EXECUTE===task+'@'+commit,'EXECUTION_LOCK');
  process.umask(0o077);
  const out=destination(v.out,root,v.resume);
  if(!v.resume) mkdirSync(out,{mode:0o700});
  const adapter = await host.open(plan,out);
  const stop = new AbortController();
  const interrupt = () => stop.abort();
  try {
    check(adapter.releaseCommit===commit && adapter.privateQualification===true &&
      adapter.synthetic===false && adapter.liveBilling===false && digest(adapter.imageSha256),'ADAPTER');
    if(task==='soak') {
      process.on('SIGINT',interrupt);
      process.on('SIGTERM',interrupt);
    }
    const result = await runners.get(task)({commit,scope,root,out,adapter,resume:v.resume,signal:stop.signal});
    const filename = task==='soak'?'soak-'+result.window:task;
    writeNew(join(out,filename+'.json'),jsonLine({...result,imageSha256:adapter.imageSha256,
      inputSha256:plan.config.inputSha256,approvalSha256:process.env.DRAPIXAI_STEP3_APPROVAL_SHA256,
      privateCandidate:true}));
    console.log('Private candidate recorded. Independent review required.');
    if(result.uninterrupted===false) process.exitCode=2;
  } finally {
    process.off('SIGINT',interrupt);
    process.off('SIGTERM',interrupt);
    await adapter.close?.();
  }
}
main().catch(error=>{
  console.error(/^STEP3_[A-Z_]+$/.test(error.message)?error.message:'STEP3_FAILED');
  process.exitCode=1;
});
