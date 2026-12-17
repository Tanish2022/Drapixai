import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { PrivatePreviewVault } from '../lib/temporary-preview';

async function main() {
  const files=new Map<string,Buffer>();
  const alerts:string[]=[];
  let clock=1_000_000, keep=false;
  const vault=new PrivatePreviewVault({
    async putIfAbsent(id,bytes){if(files.has(id))return false; files.set(id,bytes);return true;},
    async get(id){return files.get(id)??null;},
    async erase(id){if(!keep)files.delete(id);},
    async absent(id){return !files.has(id);},
  }, async e=>{ alerts.push(e.id); },()=>clock);
  const scope={userId:1,keyId:2,productId:'tee',requestId:'job',session:randomBytes(32).toString('hex')};
  const data=randomBytes(1024);
  const yes=async()=>true;
  await assert.rejects(vault.saveApproved(scope,data,clock-300000));
  await vault.saveApproved(scope,data,clock-299000);
  const sealed=[...files.values()][0];
  assert.ok(!sealed.includes(data));
  assert.equal(await vault.read({...scope,userId:3},yes),null);
  assert.equal(await vault.read({...scope,session:randomBytes(32).toString('hex')},yes),null);
  assert.equal(await vault.read(scope,async()=>false),null);
  sealed[30]^=1;
  await assert.rejects(vault.read(scope,yes));
  sealed[30]^=1;
  assert.deepEqual((await vault.read(scope,yes))?.bytes,data);
  clock+=1000;
  assert.equal(await vault.read(scope,yes),null);
  await vault.sweep();
  assert.equal(files.size,0);
  await vault.saveApproved(scope,data);
  assert.ok(vault.confirm(scope,clock));
  clock+=1799999;
  assert.ok(vault.confirm(scope,clock));
  assert.deepEqual((await vault.read(scope,yes))?.bytes,data);
  clock++;
  keep=true;
  await vault.sweep();
  assert.equal(alerts.length,1);
  assert.equal(await vault.read(scope,yes),null);
  assert.equal(files.size,1);
  keep=false;
  clock+=15000;
  await vault.sweep();
  assert.equal(files.size,0);
  assert.equal(alerts.length,1);
  const reasons:string[]=[];
  let release!:()=>void;
  const waiting=new Promise<void>(done=>{release=done;});
  const slow = new PrivatePreviewVault({
    async putIfAbsent(id,bytes){await waiting;files.set(id,bytes);return true;},
    async get(id){return files.get(id)??null;},
    async erase(id){files.delete(id);},
    async absent(id){return !files.has(id);}
  },async incident=>{reasons.push(incident.reason);if(reasons.length===1)throw Error('offline');},()=>clock);
  const writing=slow.saveApproved(scope,data);
  await slow.cancel(scope);
  assert.equal(await slow.read(scope,yes),null);
  clock+=59000;await slow.sweep();assert.equal(reasons.length,0);
  clock+=1000;await slow.sweep();assert.deepEqual(reasons,['deadline']);
  clock+=1000;release();await assert.rejects(writing,/PREVIEW_EXPIRED/);
  assert.equal(files.size,0);
  await slow.sweep();assert.deepEqual(reasons,['deadline','deadline']);
  await slow.saveApproved(scope,data);
  await slow.cancel(scope);
  assert.equal(files.size,0);
  console.log('PASS cancellation during a pending write, 60-second deadline, late erase and alert retry');
  console.log('PASS encrypted preview, shopper binding, integrity, consent, disconnect deadline, fixed expiry and first-failure alert');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
