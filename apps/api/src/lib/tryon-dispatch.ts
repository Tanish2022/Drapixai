import type { PrismaClient } from '@prisma/client';
import { markUsageDispatched, releaseProvenNoResultUsage, type QuotaTicket } from './quota-reservations';
import { dispatchTryOnSlot, observeTryOnTerminalResponse, releaseTryOnSlot, type TryOnLease } from './tryon-concurrency';

type DispatchDependencies = {
  fence?: typeof transportFence;
  terminal?: typeof recordTerminal;
  markUsage: typeof markUsageDispatched;
  releaseQuota: typeof releaseProvenNoResultUsage;
  dispatchSlot: typeof dispatchTryOnSlot;
  observe: typeof observeTryOnTerminalResponse;
  releaseSlot: typeof releaseTryOnSlot;
};

// A crash before this conditional write is provably pre-transport. Once
// written only a worker receipt or verified operator evidence can clear it.
async function transportFence(db: PrismaClient, ticket: QuotaTicket, leaseToken: string) {
  const changed = await db.usageReservation.updateMany({
    where: { ...ticket, status: 'reserved', leaseToken, transportAt: null, terminalAt: null, slotClearedAt: null },
    data: { transportAt: new Date() },
  });
  if (changed.count !== 1) throw Error('TRYON_ADMISSION_LEASE_LOST');
}

async function recordTerminal(db: PrismaClient, ticket: QuotaTicket, leaseToken: string) {
  const changed = await db.usageReservation.updateMany({
    where: { ...ticket, leaseToken, terminalAt: null },
    data: { terminalAt: new Date() },
  });
  if (changed.count !== 1) throw Error('TRYON_QUOTA_RECONCILIATION_REQUIRED');
}

export function createTryOnDispatcher(dependencies: DispatchDependencies) {
  const { fence = transportFence, terminal = recordTerminal } = dependencies;
  return async function dispatch(
    prisma: PrismaClient,
    ticket: QuotaTicket,
    lease: TryOnLease,
    send: (reservationId: string) => Promise<Response>,
  ) {
    let marked = false, transportInvoked = false;
    try {
      if (lease.signal.aborted) throw new Error('TRYON_ADMISSION_LEASE_LOST');
      await dependencies.markUsage(prisma, ticket, undefined, lease.token);
      marked = true;
      lease.reservationId = ticket.id;
      await dependencies.dispatchSlot(lease);
      if (lease.signal.aborted) throw Error('TRYON_ADMISSION_LEASE_LOST');
      await fence(prisma, ticket, lease.token);

      // From this point a lost reply can mean the worker is still rendering.
      transportInvoked = true;
      const response = await send(ticket.id);
      dependencies.observe(lease, response);
      if (lease.phase !== 'terminal') {
        throw new Error(response.status === 504 ? 'AI_REQUEST_TIMEOUT' : 'AI_WORK_OUTCOME_UNCONFIRMED');
      }
      try {
        await terminal(prisma, ticket, lease.token);
      } catch {
        lease.journalTerminal = true;
        throw Error('TRYON_QUOTA_RECONCILIATION_REQUIRED');
      }

      if (!response.ok) {
        const workState = response.headers.get('x-drapixai-work-state');
        const reason = workState === 'not-dispatched' ? 'ai_not_dispatched' : 'ai_terminal_failure';
        try {
          await dependencies.releaseQuota(prisma, ticket, reason, lease.token);
        } catch {
          throw new Error('TRYON_QUOTA_RECONCILIATION_REQUIRED');
        }
      }
      return response;
    } finally {
      let quotaReleaseFailed = false;
      if (!transportInvoked) {
        // An admission failure before send() cannot have created remote work.
        lease.phase = 'terminal';
        try {
          // The fence write itself may have committed despite a lost response.
          if (marked) {
            await terminal(prisma, ticket, lease.token).catch(() => { lease.journalTerminal = true; });
          }
          await dependencies.releaseQuota(prisma, ticket, 'transport_not_invoked', lease.token);
        } catch {
          quotaReleaseFailed = true;
        }
      }
      await dependencies.releaseSlot(lease);
      if (quotaReleaseFailed) throw new Error('TRYON_QUOTA_RECONCILIATION_REQUIRED');
    }
  };
}

export const dispatchTryOnWithUsage = createTryOnDispatcher({
  markUsage: markUsageDispatched,
  releaseQuota: releaseProvenNoResultUsage,
  dispatchSlot: dispatchTryOnSlot,
  observe: observeTryOnTerminalResponse,
  releaseSlot: releaseTryOnSlot,
});
