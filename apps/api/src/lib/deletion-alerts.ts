import { createHash, randomUUID } from 'node:crypto';
import type { createClient } from 'redis';

type Client = ReturnType<typeof createClient>;
type Channel = 'email' | 'whatsapp' | 'dashboard';
type Recipient = 'founder' | 'technicalLead';
type Actor = { userId: number; mfaVerified: boolean };
type Incident = { id: string; due: number; detected: number; reason: 'failed' | 'deadline' };
type Message = { incident: string; recipient: Recipient; channel: Channel; minute: number; deliveryId: string };
type DeliveryPort = (message: Readonly<Message>, signal: AbortSignal) =>
  Promise<{ deliveryId: string; status: 'delivered' | 'queued' | 'failed' }>;
type Sender = (message: Message, signal: AbortSignal) => Promise<void>;

// Each transport must deduplicate on deliveryId, including ambiguous timeouts.
// An email/WhatsApp provider accepting a job is not a delivery confirmation.
export function alertDeliveryAdapters(ports: Record<Channel, DeliveryPort>): Sender {
  return async (message, signal) => {
    const receipt = await ports[message.channel](Object.freeze(message), signal);
    if (receipt?.deliveryId !== message.deliveryId || receipt.status !== 'delivered') {
      throw Error('ALERT_DELIVERY_UNCONFIRMED');
    }
  };
}
const index = 'drapixai:{deletion-alerts}:due';
const channels: Channel[] = ['email','whatsapp','dashboard'];
const recipients: Recipient[] = ['founder','technicalLead'];
const fields = recipients.flatMap(who => channels.map(channel => who + ':' + channel));
// A field exists only after a confirmed first delivery. Test all six atomically
// both when acknowledging and when a worker finishes its in-flight sends.
const retireIfAcknowledged = `
  if redis.call('HEXISTS',KEYS[2],'acknowledgedBy')==1 then
    for i=4,#ARGV do
      if redis.call('HEXISTS',KEYS[2],ARGV[i])==0 then return 1 end
    end
    redis.call('ZREM',KEYS[1],ARGV[1])
    return 1
  end
`;

// Private rehearsal. The dispatcher must use the delivery ID for idempotency,
// enforce a network timeout and never attach shopper, file or session details.
// Only server-authenticated staff identities may be passed to acknowledge().
export class DeletionAlerts {
  constructor(private db: Client, private staff: Record<Recipient,number>,
    private send: Sender, private now = Date.now) {
    if (staff.founder === staff.technicalLead ||
        recipients.some(r=>!Number.isSafeInteger(staff[r]) || staff[r]<1)) throw Error('INVALID_RESPONDERS');
  }

  async raise(event: Incident) {
    // Deadline escalation and the initial erase failure describe the same incident.
    const id = createHash('sha256').update(JSON.stringify([event.id,event.due])).digest('hex');
    await this.db.eval(`
      if redis.call('HSETNX',KEYS[2],'start',ARGV[2])==1 then
        redis.call('ZADD',KEYS[1],ARGV[2],ARGV[1])
      end
      redis.call('HSET',KEYS[2],ARGV[3],'1')
    `,{keys:[index,index+':'+id],arguments:[id,String(event.detected),event.reason]});
    await this.dispatch(id);
    return id;
  }

  async tick() {
    const due = await this.db.zRangeByScore(index,0,this.now(),{LIMIT:{offset:0,count:20}});
    await Promise.all(due.map(id=>this.dispatch(id)));
  }

  async acknowledge(id: string, actor: Actor) {
    if (!/^[a-f0-9]{64}$/.test(id) || actor.mfaVerified!==true ||
        !recipients.some(role=>this.staff[role]===actor.userId)) throw Error('FORBIDDEN');
    return (await this.db.eval(`
      if redis.call('EXISTS',KEYS[2])==0 then return 0 end
      if redis.call('HSETNX',KEYS[2],'acknowledgedBy',ARGV[2])==0 then return 0 end
      redis.call('HSET',KEYS[2],'acknowledgedAt',ARGV[3])
      ${retireIfAcknowledged}
    `,{keys:[index,index+':'+id],arguments:[id,String(actor.userId),String(this.now()),...fields]}))===1;
  }

  private async dispatch(id: string) {
    const key = index+':'+id, now = this.now(), token = randomUUID();
    // A crashed worker loses its claim after 30s. Retry only undelivered
    // channels. A delayed worker sends the current reminder, never a backlog.
    const start = await this.db.eval(`
      local due=redis.call('ZSCORE',KEYS[1],ARGV[1])
      if not due or tonumber(due)>tonumber(ARGV[2]) then return false end
      redis.call('ZADD',KEYS[1],tonumber(ARGV[2])+30000,ARGV[1])
      redis.call('HSET',KEYS[2],'owner',ARGV[3])
      return redis.call('HGET',KEYS[2],'start')
    `,{keys:[index,key],arguments:[id,String(now),token]});
    if (typeof start!=='string') return;
    const elapsed = Math.floor((now-Number(start))/60000);
    const minute = elapsed>=30 ? 30+60*Math.floor((elapsed-30)/60) : elapsed>=15 ? 15 : elapsed>=5 ? 5 : 0;
    const next = minute>=30 ? minute+60 : minute===15 ? 30 : minute===5 ? 15 : 5;
    const results = await Promise.allSettled(recipients.flatMap(recipient=>channels.map(async channel=>{
      const field = recipient+':'+channel;
      const [ack,owner,last] = await this.db.hmGet(key,['acknowledgedBy','owner',field]);
      // Even after a long outage, retry a missing first contact with its original
      // delivery ID. Acknowledgement cancels only subsequent reminders.
      if (owner!==token || (last!==null && (ack || Number(last)>=minute))) return;
      const slot = last===null ? 0 : minute;
      let timer: NodeJS.Timeout | undefined;
      const controller = new AbortController();
      try {
        await Promise.race([
          this.send({incident:id,recipient,channel,minute:slot,deliveryId:[id,field,slot].join(':')},controller.signal),
          new Promise<never>((_, reject) => {
            timer=setTimeout(()=>reject(Error('ALERT_SEND_TIMEOUT')),10_000);
          }),
        ]);
      } finally { clearTimeout(timer); controller.abort(); }
      await this.db.eval("if redis.call('HGET',KEYS[1],'owner')==ARGV[1] then redis.call('HSET',KEYS[1],ARGV[2],ARGV[3]) end",
        {keys:[key],arguments:[token,field,String(slot)]});
    })));
    const nextDue = results.some(r=>r.status==='rejected') ? now+30000 : Number(start)+next*60000;
    await this.db.eval(`
      if redis.call('HGET',KEYS[2],'owner')==ARGV[2] then
        redis.call('ZADD',KEYS[1],'XX',ARGV[3],ARGV[1])
        ${retireIfAcknowledged}
      end
    `,{keys:[index,key],arguments:[id,token,String(nextDue),...fields]});
  }
}
