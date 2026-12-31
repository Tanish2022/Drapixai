import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createClient } from 'redis';
import { alertDeliveryAdapters, DeletionAlerts } from '../lib/deletion-alerts';
import * as admission from '../lib/tryon-concurrency';
const wait=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));

async function main() {
  const nonce=process.env.DRAPIXAI_ADMISSION_FIXTURE_NONCE || '';
  assert.match(nonce,/^[a-f0-9]{16}$/);
  const container=`drapixai-admission-cache-${nonce}`;
  const target=new URL(process.env.REDIS_URL!); assert.equal(target.hostname,'127.0.0.1'); assert.equal(target.pathname,'/15');
  process.env.NODE_ENV='test'; process.env.DRAPIXAI_TRYON_ADMISSION_EPOCH=crypto.randomUUID();
  process.env.DRAPIXAI_MAX_CONCURRENT_TRYONS='3'; process.env.DRAPIXAI_TENANT_MAX_CONCURRENT_TRYONS='1'; process.env.DRAPIXAI_TRYON_SLOT_LEASE_MS='400';
  let control=createClient({url:target.toString(),socket:{reconnectStrategy:false}}); control.on('error',()=>undefined); await control.connect();
  let runId=await admission.redisRunId(control),groups=0;
  const pass=(message:string)=>{groups++;console.log('PASS '+message);};
  const acquire=async(id:number,signal?:AbortSignal)=>{const result=await admission.acquireTryOnSlot(id,signal);if(!result.ok)throw Error(result.reason);return result.lease;};
  const receipt=(lease:admission.TryOnLease,state:string,status=200,requestId=lease.token)=>new Response(status===204?null:'synthetic',{status,headers:{'x-drapixai-admission-protocol':'1','x-drapixai-work-state':state,'x-request-id':requestId}});
  try {
    assert.equal((await admission.acquireTryOnSlot(1)).ok,false);
    await assert.rejects(admission.acknowledgeTryOnWorkersIdle(control,'0'.repeat(40),'owned-fixture-idle'));
    await admission.acknowledgeTryOnWorkersIdle(control,runId,'owned-fixture-idle');
    pass('Missing or wrong restart identity fails closed until an explicit idle-worker acknowledgement');
    for (const failed of ['email','whatsapp','dashboard'] as const) {
      let now = 0;
      const delivered = new Set<string>(), attempts: string[] = [];
      const port = (channel: string): Parameters<typeof alertDeliveryAdapters>[0]['email'] =>
        async (message, signal) => {
          assert.equal(signal.aborted,false);
          assert.equal(message.channel,channel);
          assert.equal(message.minute,0);
          attempts.push(message.deliveryId);
          if (channel===failed && message.recipient==='technicalLead') {
            if (now===0) return {deliveryId:message.deliveryId,status:'queued'};
            if (now===30000) return {deliveryId:'wrong-request',status:'delivered'};
          }
          assert(!delivered.has(message.deliveryId));
          delivered.add(message.deliveryId);
          return {deliveryId:message.deliveryId,status:'delivered'};
        };
      const send = alertDeliveryAdapters({email:port('email'),whatsapp:port('whatsapp'),dashboard:port('dashboard')});
      const worker = () => new DeletionAlerts(control,{founder:11,technicalLead:12},send,()=>now);
      const event={id:'early-'+failed,due:0,detected:0,reason:'failed' as const};
      const id = await worker().raise(event);
      assert.equal(delivered.size,5);
      assert(await worker().acknowledge(id,{userId:11,mfaVerified:true}));
      now=29999; await worker().tick(); assert.equal(attempts.length,6);
      now=30000; await worker().tick(); assert.equal(delivered.size,5);
      // Resume past a reminder boundary. Retry initial slot 0, never slot 15.
      now=900000; await Promise.all([worker().tick(),worker().tick()]);
      assert.equal(delivered.size,6);
      assert.equal(await control.zScore('drapixai:{deletion-alerts}:due',id),null);
      now=5400000; await worker().raise({...event,reason:'deadline'}); await worker().tick();
      assert.equal(attempts.length,8);
      assert.equal(attempts.filter(a=>a===id+':technicalLead:'+failed+':0').length,3);
      pass('Early MFA acknowledgement preserves first '+failed+' retries across worker changes and stops reminders');
    }
    {
      let now=0, sends=0;
      const worker = new DeletionAlerts(control,{founder:11,technicalLead:12},async m=>{
        if (m.channel==='email' && m.recipient==='founder' && !now) {
          assert(await worker.acknowledge(m.incident,{userId:12,mfaVerified:true}));
          throw Error('simulated provider interruption');
        }
        sends++;
      },()=>now);
      await worker.raise({id:'in-flight',due:0,detected:0,reason:'failed'});
      assert.equal(sends,5);
      now=30000; await worker.tick(); assert.equal(sends,6);
      now=300000; await worker.tick(); assert.equal(sends,6);
      pass('Acknowledgement during dispatch does not drop an in-flight failure');
    }
    {
    let minute=0, retry=true;
    const sent = new Set<string>();
    const worker=()=>new DeletionAlerts(control,{founder:11,technicalLead:12},async m=>{
      if (retry && m.recipient==='founder' && m.channel==='email') { retry=false; throw Error('fixture'); }
      if (sent.has(m.deliveryId)) throw Error('duplicate delivery');
      sent.add(m.deliveryId);
    },()=>minute*60000);
    const event={id:'opaque',due:0,detected:0,reason:'failed' as const};
    const [id,secondId]=await Promise.all([worker().raise(event),worker().raise(event)]);
    assert.equal(id,secondId);
    assert.equal(sent.size,5);
    for (const [at,expected] of [[0.5,6],[4,6],[5,12],[12,12]]) {
      minute=at;
      await Promise.all([worker().tick(),worker().tick()]);
      assert.equal(sent.size,expected);
    }
    await assert.rejects(worker().acknowledge(id,{userId:11,mfaVerified:false}),/FORBIDDEN/);
    await assert.rejects(worker().acknowledge(id,{userId:13,mfaVerified:true}),/FORBIDDEN/);
    const results=await Promise.all([11,12].map(userId=>worker().acknowledge(id,{userId,mfaVerified:true})));
    assert.equal(results.filter(Boolean).length,1);
    const incidentKey='drapixai:{deletion-alerts}:due:'+id;
    assert.equal(await control.hGet(incidentKey,'acknowledgedBy'),results[0]?'11':'12');
    assert.equal(await control.hGet(incidentKey,'acknowledgedAt'),String(12*60000));
    for (const who of ['founder','technicalLead']) for (const channel of ['email','whatsapp','dashboard']) {
      assert.ok(sent.has([id,who,channel,0].join(':')));
    }
    minute=15;
    await worker().raise({...event,reason:'deadline'});
    await worker().tick();
    assert.equal(sent.size,12);
    pass('Deletion incident retries a failed channel, survives a worker change and stops on either verified acknowledgement');
    minute=0;
    await worker().raise({...event,id:'other'});
    for (const [at,expected] of [[5,24],[15,30],[30,36],[89,36],[90,42],[150,48]]) {
      minute=at;
      await worker().tick();
      assert.equal(sent.size,expected);
    }
    pass('Both responders receive all three synthetic channels at 0, 5, 15, 30, 90 and 150 minutes');
    }
    {
    process.env.DRAPIXAI_FIFO_QUEUE='1';
    process.env.DRAPIXAI_QUEUE_TOTAL='3';
    process.env.DRAPIXAI_QUEUE_PER_MERCHANT='2';
    const job=(id:number)=>admission.queueReference(id,1,'shirt',crypto.randomBytes(32).toString('hex'))!;
    const a=job(1), b=job(1), c=job(2);
    assert.ok((await admission.pollQueue(1,a))?.ready);
    assert.equal((await admission.pollQueue(1,b))?.position,2);
    assert.equal(await admission.pollQueue(1,job(1)),null);
    assert.equal((await admission.pollQueue(2,c))?.position,3);
    assert.equal(await admission.pollQueue(3,job(3)),null);
    assert.equal((await admission.acquireTryOnSlot(1,undefined,b)).ok,false);
    const queue='drapixai:tryon-concurrency:queue';
    const entries=JSON.parse((await control.get(queue))!);
    entries[0].seen-=21000;
    await control.set(queue,JSON.stringify(entries));
    assert.ok((await admission.pollQueue(1,b))?.ready);
    assert.ok((await admission.pollQueue(1,a))?.ready);
    const aLease=await admission.acquireTryOnSlot(1,undefined,a);
    assert.ok(aLease.ok);
    await assert.rejects(admission.pollQueue(1,a),/QUEUE_CLOSED/);
    assert.equal((await admission.acquireTryOnSlot(1,undefined,a)).ok,false);
    const bLease=await admission.acquireTryOnSlot(1,undefined,b);
    assert.ok(bLease.ok);
    await admission.releaseTryOnSlot(aLease.lease);
    await admission.releaseTryOnSlot(bLease.lease);
    const expired=JSON.parse((await control.get(queue))!);
    expired[0].seen-=301000;
    await control.set(queue,JSON.stringify(expired));
    assert.equal((await admission.pollQueue(4,job(4)))?.position,1);
    assert.equal((await admission.pollQueue(2,c))?.position,2);
    await admission.cancelQueue(1,c);
    assert.equal((await admission.pollQueue(2,c))?.position,2);
    await Promise.all([admission.cancelQueue(2,c),admission.cancelQueue(2,c)]);
    await assert.rejects(admission.pollQueue(2,c),/QUEUE_CLOSED/);
    assert.equal((await admission.pollQueue(3,job(3)))?.position,2);
    pass('Cancelling twice frees one place, denies late polls and leaves other tenants alone');
    await control.del(queue);
    delete process.env.DRAPIXAI_FIFO_QUEUE;
    }
    pass('FIFO tenant/global bounds, reconnect priority, five-minute expiry and atomic single dispatch');
    const first=await acquire(1),second=await acquire(2),third=await acquire(3);
    assert.deepEqual(await admission.acquireTryOnSlot(1),{ok:false,reason:'TENANT_CONCURRENCY_LIMIT'});
    assert.deepEqual(await admission.acquireTryOnSlot(4),{ok:false,reason:'GLOBAL_CAPACITY_BUSY'});
    for(const lease of [first,second,third])await admission.releaseTryOnSlot(lease);
    pass('Atomic tenant/global limits and ordinary undispatched release remain enforced');
    const renewed=await acquire(5); await wait(1100);
    assert.equal(renewed.signal.aborted,false); assert.equal((await admission.acquireTryOnSlot(5)).ok,false);
    const savedNow=Date.now; try{Date.now=()=>savedNow()+86400000;assert.equal((await admission.acquireTryOnSlot(5)).ok,false);}finally{Date.now=savedNow;}
    await admission.releaseTryOnSlot(renewed);
    pass('Live reserved work renews past its original lease using Redis time rather than skewed API clocks');
    const crashed=await acquire(6);admission.stopTryOnHeartbeatForTests(crashed);await wait(600);
    const recovered=await acquire(6);await assert.rejects(admission.dispatchTryOnSlot(crashed),/LEASE_LOST/);await admission.releaseTryOnSlot(crashed);await admission.releaseTryOnSlot(recovered);
    pass('A crashed undispatched reservation expires; a stale owner cannot dispatch or remove its replacement');
    const held=await acquire(7);await admission.dispatchTryOnSlot(held);await wait(1100);
    assert.equal(await control.sendCommand(['ZSCORE',admission.ADMISSION_KEYS.global,held.token]),'inf');
    assert.equal(await control.pTTL(admission.ADMISSION_KEYS.global),-1);
    assert.equal((await admission.acquireTryOnSlot(7)).ok,false);
    await admission.releaseTryOnSlot(held);assert.equal(await control.hLen(admission.ADMISSION_KEYS.uncertain),1);
    const other=await acquire(8);await admission.releaseTryOnSlot(other);assert.equal(await control.pTTL(admission.ADMISSION_KEYS.global),-1);
    await admission.closeTryOnConcurrencyForTests();assert.equal((await admission.acquireTryOnSlot(7)).ok,false);
    pass('Dispatched/uncertain work survives lease expiry, unrelated key TTL updates and API client restart');
    admission.observeTryOnTerminalResponse(held,new Response('unbound',{status:200}));assert.equal(held.phase,'dispatched');
    admission.observeTryOnTerminalResponse(held,receipt(held,'terminal',200,crypto.randomUUID()));assert.equal(held.phase,'dispatched');
    admission.observeTryOnTerminalResponse(held,receipt(held,'uncertain',504));assert.equal(held.phase,'dispatched');
    admission.observeTryOnTerminalResponse(held,receipt(held,'terminal'));await admission.releaseTryOnSlot(held);
    assert.equal(await control.hLen(admission.ADMISSION_KEYS.uncertain),0);assert.equal(await control.zCard(admission.ADMISSION_KEYS.global),0);
    pass('Only complete protocol/request-bound terminal evidence releases a dispatched slot; status or timeout alone cannot');
    for(const [state,status] of [['not-dispatched',422],['not-dispatched',429],['terminal',500]] as const){const lease=await acquire(9);await admission.dispatchTryOnSlot(lease);admission.observeTryOnTerminalResponse(lease,receipt(lease,state,status));await admission.releaseTryOnSlot(lease);assert.equal(await control.zCard(admission.ADMISSION_KEYS.global),0);}
    pass('Typed pre-enqueue refusals and confirmed worker failure release capacity without requiring a generated result');
    const a=await acquire(10),b=await acquire(11);await admission.dispatchTryOnSlot(a);await admission.dispatchTryOnSlot(b);await admission.releaseTryOnSlot(a);await admission.releaseTryOnSlot(b);
    await assert.rejects(admission.reconcileTerminalTryOn(control,a.token,'0'.repeat(40),'owned-terminal-proof'));
    assert.equal((await admission.reconcileTerminalTryOn(control,a.token,runId,'owned-terminal-proof')).released,true);
    assert.equal(await control.zCard(admission.ADMISSION_KEYS.global),1);assert.equal(await control.sendCommand(['ZSCORE',admission.ADMISSION_KEYS.global,b.token]),'inf');
    await admission.reconcileTerminalTryOn(control,b.token,runId,'owned-terminal-proof');
    pass('Operator reconciliation is identity-bound, exact-token scoped and preserves another tenant hold');
    const linked = await acquire(10);
    linked.reservationId = crypto.randomUUID();
    await admission.dispatchTryOnSlot(linked);
    await admission.closeTryOnConcurrencyForTests();
    await admission.reconcileTerminalTryOn(control,linked.token,runId,'owned-terminal-proof');
    const marker = linked.token + ':' + linked.reservationId;
    assert.deepEqual(await admission.recoverySlots.proofs(),[marker]);
    assert.equal(await admission.recoverySlots.clear(linked.token,10),true);
    assert.equal(await admission.recoverySlots.consume(marker),1);
    assert.equal(await admission.recoverySlots.consume(marker),0);
    assert.equal(await control.zCard(admission.ADMISSION_KEYS.global),0);
    pass('After restart an operator release journals the exact durable reservation until SQL consumes it');
    const outage = await acquire(10);
    outage.reservationId = crypto.randomUUID();
    await admission.dispatchTryOnSlot(outage);
    admission.observeTryOnTerminalResponse(outage,receipt(outage,'terminal'));
    outage.journalTerminal = true;
    await admission.releaseTryOnSlot(outage);
    await admission.closeTryOnConcurrencyForTests();
    const journal = await admission.recoverySlots.proofs();
    assert.deepEqual(journal,[outage.token + ':' + outage.reservationId]);
    await admission.recoverySlots.consume(journal[0]);
    assert.equal(await control.hLen(admission.ADMISSION_KEYS.work),0);
    pass('Terminal evidence survives a database outage and API restart without leaking the slot');
    const cancel=new AbortController(),reserved=await acquire(12,cancel.signal);cancel.abort();await wait(50);assert.equal(reserved.signal.aborted,true);await assert.rejects(admission.dispatchTryOnSlot(reserved),/LEASE_LOST/);
    process.env.DRAPIXAI_TRYON_RESERVATION_MAX_MS='100';const bounded=await acquire(13);await wait(200);assert.equal(bounded.signal.aborted,true);await assert.rejects(admission.dispatchTryOnSlot(bounded),/LEASE_LOST/);delete process.env.DRAPIXAI_TRYON_RESERVATION_MAX_MS;
    pass('Client abort and an absolute pre-dispatch deadline stop renewal and cannot start remote work');
    const lost=await acquire(14);await control.del(admission.ADMISSION_KEYS.guard);await wait(200);assert.equal(lost.signal.aborted,true);await assert.rejects(admission.dispatchTryOnSlot(lost),/LEASE_LOST/);
    await admission.acknowledgeTryOnWorkersIdle(control,runId,'owned-fixture-idle');await admission.releaseTryOnSlot(lost);
    pass('Lost admission state aborts a reserved owner; renewing never silently reacquires a lost slot');
    const inspect=spawnSync('docker',['inspect','--format','{{index .Config.Labels "drapixai.admission-fixture"}}',container],{encoding:'utf8',windowsHide:true});assert.equal(inspect.status,0);assert.equal(inspect.stdout.trim(),nonce);
    const oldGuard=await control.get(admission.ADMISSION_KEYS.guard);await admission.closeTryOnConcurrencyForTests();await control.disconnect();
    assert.equal(spawnSync('docker',['restart',container],{encoding:'utf8',windowsHide:true,timeout:30000}).status,0);
    const published=spawnSync('docker',['port',container,'6379/tcp'],{encoding:'utf8',windowsHide:true});assert.equal(published.status,0);const port=/^127\.0\.0\.1:(\d+)\s*$/.exec(published.stdout)?.[1];assert.ok(port);target.port=port;process.env.REDIS_URL=target.toString();
    control=createClient({url:target.toString(),socket:{reconnectStrategy:false}});control.on('error',()=>undefined);await control.connect();const newRun=await admission.redisRunId(control);assert.notEqual(newRun,runId);
    await control.set(admission.ADMISSION_KEYS.guard,oldGuard!);assert.equal((await admission.acquireTryOnSlot(15)).ok,false);
    runId=newRun;await admission.acknowledgeTryOnWorkersIdle(control,runId,'owned-restart-idle-proof');const afterRestart=await acquire(15);await admission.releaseTryOnSlot(afterRestart);
    pass('An actual owned Redis restart invalidates even a restored old acknowledgement until new idle proof');
  } finally {await admission.closeTryOnConcurrencyForTests();if(control.isOpen)await control.disconnect();}
  console.log(`Try-on admission checks passed: ${groups} groups. Synthetic work only; no GPU.`);
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
