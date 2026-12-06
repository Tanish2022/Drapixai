import type { PrismaClient } from '@prisma/client';
import { markUsageDispatched, releaseProvenNoResultUsage, type QuotaTicket } from './quota-reservations';
import { dispatchTryOnSlot, observeTryOnTerminalResponse, releaseTryOnSlot, type TryOnLease } from './tryon-concurrency';

type DispatchDependencies = {
  markUsage: typeof markUsageDispatched;
  releaseQuota: typeof releaseProvenNoResultUsage;
  dispatchSlot: typeof dispatchTryOnSlot;
  observe: typeof observeTryOnTerminalResponse;
  releaseSlot: typeof releaseTryOnSlot;
};

export function createTryOnDispatcher(dependencies: DispatchDependencies) {
  return async function dispatch(
    prisma: PrismaClient,
    ticket: QuotaTicket,
    lease: TryOnLease,
    send: (reservationId: string) => Promise<Response>,
  ) {
    let transportInvoked = false;
    try {
      if (lease.signal.aborted) throw new Error('TRYON_ADMISSION_LEASE_LOST');
      await dependencies.markUsage(prisma, ticket);
      await dependencies.dispatchSlot(lease);

      // From this point a lost reply can mean the worker is still rendering.
      transportInvoked = true;
      const response = await send(ticket.id);
      dependencies.observe(lease, response);
      if (lease.phase !== 'terminal') {
        throw new Error(response.status === 504 ? 'AI_REQUEST_TIMEOUT' : 'AI_WORK_OUTCOME_UNCONFIRMED');
      }

      if (!response.ok) {
        const workState = response.headers.get('x-drapixai-work-state');
        const reason = workState === 'not-dispatched' ? 'ai_not_dispatched' : 'ai_terminal_failure';
        try {
          await dependencies.releaseQuota(prisma, ticket, reason);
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
          await dependencies.releaseQuota(prisma, ticket, 'transport_not_invoked');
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
