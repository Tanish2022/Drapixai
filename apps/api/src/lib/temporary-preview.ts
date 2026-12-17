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
type RecordState = { key: Buffer; firstConfirmed?: number; due: number; deleting: boolean; alerted: boolean };
const fiveMinutes = 300000, halfHour = 1800000;
const idFor = (s:Scope) => {
  if (!/^[a-f0-9]{64}$/.test(s.session) || !s.requestId || !s.productId || !Number.isSafeInteger(s.userId)
      || !Number.isSafeInteger(s.keyId)) throw Error('INVALID_PREVIEW_SCOPE');
  return createHash('sha256').update(JSON.stringify([s.userId,s.keyId,s.productId,s.session,s.requestId])).digest('hex');
};

// One process owns a job and its unwrapped data key. Use a durable expiry index
// and coordinated key management before integrating with a distributed service.
export class PrivatePreviewVault {
  private readonly jobs = new Map<string, RecordState>();
  constructor(private readonly store:EphemeralStore,
    private readonly alert:(incident:{id:string; due:number; detected:number})=>Promise<void>,
    private readonly now:()=>number = Date.now) {}

  async saveApproved(scope:Scope, bytes:Buffer, disconnectedAt?:number) {
    const id=idFor(scope), now=this.now();
    const due=Math.min(now,disconnectedAt ?? now)+fiveMinutes;
    if (!Number.isSafeInteger(due) || due<=now || !bytes.length || bytes.length>64*1024*1024 ||
        this.jobs.has(id) || this.jobs.size>=100) throw Error('PREVIEW_UNAVAILABLE');
    const key=randomBytes(32), iv=randomBytes(12);
    const cipher=createCipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(Buffer.from(id));
    const sealed=Buffer.concat([iv,cipher.update(bytes),cipher.final(),cipher.getAuthTag()]);
    const state={key,due,deleting:false,alerted:false};
    this.jobs.set(id,state);
    try {
      if (!await this.store.putIfAbsent(id,sealed)) {
        key.fill(0);
        this.jobs.delete(id);
        throw Error('PREVIEW_EXISTS');
      }
    } catch(error) {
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
    if(!state || state.deleting || this.now()>=state.due) return false;
    if(state.firstConfirmed!==undefined) return true;
    if(!Number.isSafeInteger(settledAt) || settledAt>this.now() || settledAt>=state.due ||
        settledAt<state.due-fiveMinutes) return false;
    state.firstConfirmed=settledAt;
    state.due=settledAt+halfHour;
    return true;
  }

  async read(scope:Scope, hasCurrentConsent:()=>Promise<boolean>) {
    const id=idFor(scope), state=this.jobs.get(id);
    if(!state || state.deleting || this.now()>=state.due) return null;
    const sealed=await this.store.get(id);
    if(!sealed || !await hasCurrentConsent() || this.jobs.get(id)!==state || state.deleting || this.now()>=state.due) return null;
    const decrypt=createDecipheriv('aes-256-gcm',state.key,sealed.subarray(0,12));
    decrypt.setAAD(Buffer.from(id));
    decrypt.setAuthTag(sealed.subarray(-16));
    return { bytes:Buffer.concat([decrypt.update(sealed.subarray(12,-16)),decrypt.final()]), expiresAt:state.due };
  }

  async cancel(scope:Scope) {
    const id=idFor(scope), state=this.jobs.get(id);
    if (state) await this.remove(id,state);
  }

  async sweep() {
    await Promise.all([...this.jobs].filter(([,s])=>s.deleting || s.due<=this.now()).map(([id,s])=>this.remove(id,s)));
  }

  private async remove(id:string,state:RecordState) {
    state.deleting=true;
    state.key.fill(0);
    try {
      await this.store.erase(id);
      if(!await this.store.absent(id)) throw Error('ERASURE_UNCONFIRMED');
      if(this.jobs.get(id)===state) this.jobs.delete(id);
    } catch {
      if(!state.alerted) {
        state.alerted=true;
        void Promise.resolve().then(()=>this.alert({id,due:state.due,detected:this.now()}))
          .catch(()=>{state.alerted=false;});
      }
    }
  }
}
