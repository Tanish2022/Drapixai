import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createTryOnDispatcher } from '../lib/tryon-dispatch';
import { observeTryOnTerminalResponse, type TryOnLease } from '../lib/tryon-concurrency';
import { aiTransportFailure } from '../lib/ai-client';
import { bindTryOn, lookupTryOn, recoveryStatus } from '../lib/tryon-recovery';
import { recoveryAction } from '../services/tryon-reconciliation';
import type { UsageReservation } from '@prisma/client';

async function main() {
  const modes=['success','mark-failed','dispatch-denied','timeout','no-receipt','wrong-request','validation','quota','spool-failed','quota-at-result','worker-failed','cleanup-failed','aborted'] as const;
  for(const mode of modes){
    const token=crypto.randomUUID(),controller=new AbortController();if(mode==='aborted'||mode==='cleanup-failed')controller.abort();
    const lease:TryOnLease={token,tenantKey:'synthetic',globalKey:'synthetic',guard:'synthetic',phase:'reserved',signal:controller.signal};
    const ticket={id:crypto.randomUUID(),userId:1,apiKeyId:2,requestId:crypto.randomUUID(),kind:'tryon' as const};
    let sends=0,marks=0,releases=0;const quotaReasons:string[]=[];
    const dispatcher=createTryOnDispatcher({
      fence:async()=>{},terminal:async()=>{},
      markUsage:async()=>{marks++;if(mode==='mark-failed')throw new Error('SYNTHETIC_MARK_FAILURE');},
      dispatchSlot:async item=>{if(mode==='dispatch-denied')throw new Error('TRYON_ADMISSION_LEASE_LOST');item.phase='dispatched';},
      observe:observeTryOnTerminalResponse,
      releaseQuota:async(_db,actual,reason)=>{assert.equal(actual,ticket);quotaReasons.push(reason);if(mode==='cleanup-failed')throw new Error('PRIVATE-DB-DETAIL');return true;},
      releaseSlot:async item=>{assert.equal(item,lease);releases++;},
    });
    const operation=dispatcher({} as any,ticket,lease,async(reservationId)=>{
      assert.equal(reservationId,ticket.id);
      assert.equal(marks,1);
      assert.equal(lease.phase,'dispatched');
      sends++;if(mode==='timeout')throw new Error('AI_REQUEST_TIMEOUT');
      const status=mode==='validation'?422:['quota','quota-at-result'].includes(mode)?429:mode==='spool-failed'?503:mode==='worker-failed'?500:200;
      const state=['validation','quota','spool-failed'].includes(mode)?'not-dispatched':'terminal';
      const headers:Record<string,string>=mode==='no-receipt'?{}:{'x-drapixai-admission-protocol':'1','x-drapixai-work-state':state,'x-request-id':mode==='wrong-request'?crypto.randomUUID():token};
      return new Response('synthetic',{status,headers});
    });
    const noCall=['mark-failed','dispatch-denied','cleanup-failed','aborted'].includes(mode);
    // cleanup-failed exercises cleanup before any send, with durable quota
    // failure preventing a misleading retryable reply.
    if(['success','validation','quota','spool-failed','quota-at-result','worker-failed'].includes(mode))await operation;
    else await assert.rejects(operation,error=>{
      assert.ok(error instanceof Error);assert.ok(!error.message.includes('PRIVATE'));
      if(mode==='cleanup-failed')assert.equal(aiTransportFailure(error)?.body.retryable,false);
      return true;
    });
    assert.equal(releases,1);
    assert.equal(sends,noCall?0:1);
    if(noCall)assert.deepEqual(quotaReasons,['transport_not_invoked']);
    else if(['validation','quota','spool-failed'].includes(mode))assert.deepEqual(quotaReasons,['ai_not_dispatched']);
    else if(['worker-failed','quota-at-result'].includes(mode))assert.deepEqual(quotaReasons,['ai_terminal_failure']);
    else assert.deepEqual(quotaReasons,[]);
    if(['timeout','no-receipt','wrong-request'].includes(mode))assert.equal(lease.phase,'dispatched');
    else assert.equal(lease.phase,'terminal');
    console.log('PASS actual dispatch orchestration: '+mode);
  }
  const owner = { userId: 1, apiKeyId: 2, productId: 'shirt', publicApi: false };
  const key = crypto.randomBytes(32).toString('hex');
  const bind = (body: string) => bindTryOn(owner, key, Buffer.from(body), ['standard']);
  const row = { id: crypto.randomUUID(), userId: 1, apiKeyId: 2, ...bind('one'), kind: 'tryon',
    createdAt: new Date(0), status: 'reserved', tryOnResultId: null, leaseToken: crypto.randomUUID(),
    dispatchedAt: new Date(0), transportAt: null, terminalAt: null } as UsageReservation;
  const replica = () => ({ usageReservation: { findFirst: async ({ where }: any) =>
    Object.entries(where).every(([k,v]) => v === undefined || row[k as keyof UsageReservation] === v) ? row : null } }) as any;
  assert.notEqual(bind('two').requestDigest, row.requestDigest);
  assert.equal((await lookupTryOn(replica(), owner, key, row.id))?.id, row.id);
  assert.equal((await lookupTryOn(replica(), owner, undefined, row.id))?.id, row.id);
  assert.equal(await lookupTryOn(replica(), owner, undefined), null);
  assert.equal(recoveryStatus(row), 'running');
  for (const change of [{ userId: 2 }, { apiKeyId: 9 }, { productId: 'other' }, { publicApi: true }]) {
    assert.equal(await lookupTryOn(replica(), { ...owner, ...change }, key), null);
  }
  assert.equal(await lookupTryOn(replica(), owner, key, crypto.randomUUID()), null);
  console.log('PASS restart lookup binds tenant, credential, operation, product, reference and payload');
  assert.equal(recoveryAction(row, new Date(59999)), 'skip');
  assert.equal(recoveryAction(row, new Date(60000)), 'release');
  row.transportAt = new Date(1000);
  assert.equal(recoveryAction(row, new Date(86400000)), 'await-proof');
  row.terminalAt = new Date(2000);
  assert.equal(recoveryAction(row, new Date(62000)), 'release');
  row.tryOnResultId = 1;
  row.deliveryDue = new Date(300000);
  assert.equal(recoveryAction(row, new Date(62000)), 'clear');
  assert.equal(recoveryStatus(row, 299999), 'awaiting_confirmation');
  assert.equal(recoveryStatus(row, 300000), 'expired');
  console.log('PASS stale lease recovery requires proof after dispatch and preserves pending delivery');
  const ticket = { id: row.id, userId: 1, apiKeyId: 2, requestId: crypto.randomUUID(), kind: 'tryon' as const };
  const lease: TryOnLease = { token: row.leaseToken!, tenantKey: 'tenant', globalKey: 'global', guard: 'guard',
    signal: new AbortController().signal, phase: 'reserved' };
  const calls: string[] = [];
  const dispatch = createTryOnDispatcher({
    markUsage: async () => { calls.push('mark'); }, dispatchSlot: async l => { l.phase = 'dispatched'; },
    fence: async () => { calls.push('fence'); }, terminal: async () => { throw Error('db offline'); },
    observe: observeTryOnTerminalResponse, releaseQuota: async () => assert.fail('missing terminal ledger'),
    releaseSlot: async l => { assert.equal(l.journalTerminal, true); assert.equal(l.reservationId, ticket.id); },
  });
  await assert.rejects(dispatch({} as any, ticket, lease, async () => {
    calls.push('send');
    return new Response(null, { headers: { 'x-request-id': lease.token, 'x-drapixai-work-state': 'terminal',
      'x-drapixai-admission-protocol': '1' } });
  }), /TRYON_QUOTA_RECONCILIATION_REQUIRED/);
  assert.deepEqual(calls, ['mark','fence','send']);
  console.log('PASS terminal receipt survives a lost SQL write through the release journal');
  console.log(`Try-on dispatch checks passed: ${modes.length + 3} cases. Synthetic adapters; no AI, Redis, database or email.`);
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
