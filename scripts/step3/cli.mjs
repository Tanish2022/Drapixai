import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { cells, check, checkCommit, digest, inside, jsonLine, writeNew } from './core.mjs';
import { runMatrix, loadPairs } from './matrix.mjs';
import { runParity } from './parity.mjs';
import { runBurst, runSoak, soakMs } from './capacity.mjs';
import { loadPlan, runSpeed, routePlan } from './speed.mjs';

const repo = realpathSync(fileURLToPath(new URL('../../', import.meta.url)));
const git = (...args) => execFileSync('git',['--no-optional-locks',...args],
  {cwd:repo,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const runners = new Map(Object.entries({matrix:runMatrix,burst:runBurst,soak:runSoak,parity:runParity,speed:runSpeed}));
function external(path) {
  const canonical = realpathSync(path);
  check(!inside(repo,canonical) && !canonical.split(/[\\/]/).some(v=>v.toLowerCase()==='launch-evidence'),
    'EXTERNAL_PATH_REQUIRED');
  return canonical;
}

async function main() {
  const {values:v,positionals} = parseArgs({allowPositionals:true,options:{
    'dry-run':{type:'boolean'},execute:{type:'boolean'},adapter:{type:'string'},inputs:{type:'string'},
    out:{type:'string'},resume:{type:'boolean'},
  }});
  const [task] = positionals;
  check(positionals.length===1 && runners.has(task) && !!v.execute!==!!v['dry-run'] &&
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
      else if(task==='matrix'||task==='parity') loadPairs(root);
      else check(false,'UNUSED_INPUTS');
    }
    console.log(JSON.stringify({dryRun:true,task,commit,workerBatch:1,...plan[task],inputsChecked:!!root}));
    return;
  }
  check(!git('status','--porcelain') && v.adapter && v.out, 'CLEAN_COMMIT_AND_ADAPTER_REQUIRED');
  if(task==='speed') loadPlan(root);
  if(task==='matrix'||task==='parity') loadPairs(root);
  if(task==='parity') check(cells.some(c=>scope.fineTunedPackageSha256[c]), 'NO_ENABLED_CELL');
  const destination = resolve(v.out);
  const out = join(external(dirname(destination)),basename(destination));
  check(!inside(repo,out) && basename(out).toLowerCase()!=='launch-evidence', 'EXTERNAL_PATH_REQUIRED');
  if(v.resume) check(external(out)===out && !lstatSync(out).isSymbolicLink(), 'RESUME_PATH');
  else mkdirSync(out,{mode:0o700});
  const host = await import(pathToFileURL(external(v.adapter)).href);
  const adapter = await host.open({task,commit});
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
    writeNew(join(out,filename+'.json'),jsonLine({...result,imageSha256:adapter.imageSha256}));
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
