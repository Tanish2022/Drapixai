// Standalone, private operator process. Never imported by the public API.
import { execFileSync } from 'node:child_process';
import { createPrivateKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { isAbsolute, join } from 'node:path';
import { check } from './core.mjs';
import { repo, external, privateFile, planBinding, validWindow } from './bindings.mjs';
import { requirePrivateWindow } from './qualification-auth.mjs';
import { qualificationHandler } from './qualification.mjs';
import { openQualificationWorker } from './local.mjs';

const git=(...args)=>execFileSync('git',['--no-optional-locks',...args],
  {cwd:repo,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();

async function main() {
  const env=process.env;
  check(env.DRAPIXAI_PRIVATE_QUALIFICATION_ENABLED==='1' && process.argv.length===2,'QUALIFICATION_CLOSED');
  check(process.platform==='linux' && process.getuid()!==0 && !git('status','--porcelain','--untracked-files=normal'),
    'CLEAN_COMMIT_AND_ADAPTER_REQUIRED');
  process.umask(0o077);
  const commit=git('rev-parse','HEAD');
  const scope=JSON.parse(readFileSync(join(repo,'deploy/release/launch-scope.json'),'utf8'));
  const plan=planBinding({task:'parity',commit,scope,root:external('/srv/step3/pairs'),adapter:'staging'});
  const {config:c}=plan;
  requirePrivateWindow(env,c);
  check(['standard','hd','support','scratch'].every(k=>isAbsolute(c.paths?.[k] || '')),'MODEL_PATH');
  const keys=JSON.parse(privateFile(c.serverKeys).toString('utf8'));
  const signer=createPrivateKey(privateFile(env.DRAPIXAI_STEP3_RECEIPT_KEY_FILE));
  let worker;
  const handler=qualificationHandler({plan,keys,signer,render:job=>worker.render(job)});
  const server=createServer({requestTimeout:15000,headersTimeout:5000},handler);
  server.maxConnections=12;
  server.setTimeout(20000);
  let stop;
  const stopped=new Promise(resolve=>{stop=resolve;});
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
  try {
    worker=await openQualificationWorker(plan);
    validWindow(c,12000);
    await new Promise((resolve,reject)=>{
      server.once('error',reject);
      server.listen(18973,'127.0.0.1',resolve);
    });
    const expiry=setInterval(()=>{if(Date.now()>=Date.parse(c.expiresAt))stop();},1000);
    console.log('Private qualification ready on loopback');
    await stopped;
    clearInterval(expiry);
  } finally {
    server.close();
    server.closeAllConnections();
    await worker?.close();
  }
}

main().catch(()=>{
  console.error('Private qualification unavailable');
  process.exitCode=1;
});
