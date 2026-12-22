import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

// Private rehearsal of the new retention policy. Keep the existing transient-only
// endpoint separate until the new policy, consent flow and storage are approved.
// The backing store must be encrypted, ephemeral, bounded and excluded from backups.
export interface EphemeralStore {
  putIfAbsent(id: string, ciphertext: Buffer): Promise<boolean>;
  get(id: string): Promise<Buffer | null>;
  erase(id: string): Promise<void>;
  absent(id: string): Promise<boolean>;
}
type Scope = { userId: number; keyId: number; productId: string; session: string; requestId: string };
type RecordState = {
  key: Buffer; firstConfirmed?: number; due: number; deleting: boolean; writing: boolean;
  removal?: Promise<void>; reported: Set<string>;
};
type DeletionIncident = { id: string; due: number; detected: number; reason: 'failed' | 'deadline' };
export const fiveMinutes = 300000, halfHour = 1800000;
export function sealPreview(id: string, key: Buffer, bytes: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(id));
  return Buffer.concat([iv, cipher.update(bytes), cipher.final(), cipher.getAuthTag()]);
}

export function openPreview(id: string, key: Buffer, sealed: Buffer) {
  const decrypt = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12));
  decrypt.setAAD(Buffer.from(id));
  decrypt.setAuthTag(sealed.subarray(-16));
  return Buffer.concat([decrypt.update(sealed.subarray(12, -16)), decrypt.final()]);
}
const idFor = (s:Scope) => {
  if (!/^[a-f0-9]{64}$/.test(s.session) || !s.requestId || !s.productId || !Number.isSafeInteger(s.userId)
      || !Number.isSafeInteger(s.keyId)) throw Error('INVALID_PREVIEW_SCOPE');
  return createHash('sha256').update(JSON.stringify([s.userId,s.keyId,s.productId,s.session,s.requestId])).digest('hex');
};

// One process owns a job and its unwrapped data key. Use a durable expiry index
// and coordinated key management before integrating with a distributed service.
export class PrivatePreviewVault {
  private readonly jobs = new Map<string, RecordState>();
  private readonly unsent = new Map<string, DeletionIncident>();
  constructor(private readonly store:EphemeralStore,
    private readonly alert:(incident:DeletionIncident)=>Promise<void>,
    private readonly now:()=>number = Date.now) {}

  async saveApproved(scope:Scope, bytes:Buffer, disconnectedAt?:number) {
    const id=idFor(scope), now=this.now();
    const due=Math.min(now,disconnectedAt ?? now)+fiveMinutes;
    if (!Number.isSafeInteger(due) || due<=now || !bytes.length || bytes.length>64*1024*1024 ||
        this.jobs.has(id) || this.jobs.size>=100) throw Error('PREVIEW_UNAVAILABLE');
    const key=randomBytes(32);
    const sealed=sealPreview(id,key,bytes);
    const state:RecordState={key,due,deleting:false,writing:true,reported:new Set()};
    this.jobs.set(id,state);
    try {
      const created = await this.store.putIfAbsent(id,sealed);
      state.writing = false;
      if (!created) {
        key.fill(0);
        this.jobs.delete(id);
        throw Error('PREVIEW_EXISTS');
      }
    } catch(error) {
      state.writing = false;
      if(this.jobs.get(id)===state) await this.remove(id,state);
      throw error;
    }
    if (state.deleting || this.now()>=due) {
      await this.remove(id,state);
      throw Error('PREVIEW_EXPIRED');
    }
  }

  // Call only after the first successful payment-ledger transaction. Replays
  // may not move either the reconnect deadline or the retention deadline.
  confirm(scope:Scope, settledAt:number) {
    const state=this.jobs.get(idFor(scope));
    if(!state || state.writing || state.deleting || this.now()>=state.due) return false;
    if(state.firstConfirmed!==undefined) return true;
    if(!Number.isSafeInteger(settledAt) || settledAt>this.now() || settledAt>=state.due ||
        settledAt<state.due-fiveMinutes) return false;
    state.firstConfirmed=settledAt;
    state.due=settledAt+halfHour;
    return true;
  }

  async read(scope:Scope, hasCurrentConsent:()=>Promise<boolean>) {
    const id=idFor(scope), state=this.jobs.get(id);
    if(!state || state.writing || state.deleting || this.now()>=state.due) return null;
    const sealed=await this.store.get(id);
    if(!sealed || !await hasCurrentConsent() || this.jobs.get(id)!==state || state.deleting || this.now()>=state.due) return null;
    return { bytes:openPreview(id,state.key,sealed), expiresAt:state.due };
  }

  async cancel(scope:Scope) {
    const id=idFor(scope), state=this.jobs.get(id);
    if (state) {
      state.due = Math.min(state.due,this.now());
      await this.remove(id,state);
    }
  }

  async sweep() {
    for (const [key,incident] of this.unsent) {
      this.unsent.delete(key);
      this.notify(key,incident);
    }
    await Promise.all([...this.jobs].filter(([,s])=>s.deleting || s.due<=this.now()).map(([id,s])=>this.remove(id,s)));
  }

  private report(id:string,state:RecordState,reason:DeletionIncident['reason']) {
    if(state.reported.has(reason)) return;
    state.reported.add(reason);
    const incident = {id,due:state.due,detected:this.now(),reason};
    this.notify(id + ':' + state.due + ':' + reason, incident);
  }

  private notify(key:string,incident:DeletionIncident) {
    // A failed notification must outlive a successful cleanup retry.
    void Promise.resolve().then(()=>this.alert(incident))
      .catch(()=>{this.unsent.set(key,incident);});
  }

  private async remove(id:string,state:RecordState) {
    state.deleting=true;
    state.key.fill(0);
    if((state.writing || state.removal) && this.now()>=state.due+60000) this.report(id,state,'deadline');
    // A pending write can arrive after an apparently successful deletion.
    // Keep the tombstone and erase after putIfAbsent settles.
    if(state.writing) return;
    if(state.removal) return state.removal;
    state.removal = this.erase(id,state).finally(()=>{state.removal=undefined;});
    return state.removal;
  }

  private async erase(id:string,state:RecordState) {
    let verified=false;
    try {
      await this.store.erase(id);
      verified=await this.store.absent(id);
    } catch { /* Retry on the next sweep, with access already denied. */ }
    if(!verified) this.report(id,state,'failed');
    if(this.now()>state.due+60000 || (!verified && this.now()>=state.due+60000)) this.report(id,state,'deadline');
    if(verified && this.jobs.get(id)===state) this.jobs.delete(id);
  }
}
