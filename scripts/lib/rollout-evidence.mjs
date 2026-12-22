// Structured, pseudonymous operational evidence. A reviewer must still verify
// source logs, business approvals and the identity of each independent brand.
import { websiteRoutes } from './website-routes.mjs';

function check(value, reason) {
  if (!value) throw Error(reason);
}
const hash = v => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const unique = ids => ids.every(hash) && new Set(ids).size === ids.length;
const count = n => Number.isSafeInteger(n) && n >= 0;
const past = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value) &&
  Number.isFinite(Date.parse(value)) && Date.parse(value) <= Date.now() &&
  new Date(value).toISOString() === value.replace(/(\d\d:\d\d:\d\d)Z$/, '$1.000Z');

function nextMonth(start) {
  const date = new Date(start);
  const day = date.getUTCDate();
  date.setUTCMonth(date.getUTCMonth()+2,0);
  date.setUTCDate(Math.min(day,date.getUTCDate()));
  return date.getTime();
}

function pilot(e) {
  const cohort = e.pilots;
  check(Array.isArray(cohort) && cohort.length >= 20 && unique(cohort.map(p=>p.brand)), 'PILOT_COHORT');
  const first = cohort.slice(0,5);
  check(first.map(p=>p.platform).sort().join('/') === 'custom/custom/mobile/shopify/shopify','PILOT_PLATFORMS');
  check(unique(cohort.map(p=>p.reviewSha256)), 'PILOT_EVIDENCE');
  for (const [i,p] of cohort.entries()) {
    check(['shopify','mobile','custom','api'].includes(p.platform) &&
      past(p.invitedAt) && past(p.acceptedAt) && p.staffApproved === true && past(p.staffApprovedAt) && past(p.startedAt) &&
      Date.parse(p.acceptedAt)>=Date.parse(p.invitedAt) && Date.parse(p.acceptedAt)-Date.parse(p.invitedAt)<72*3600000 &&
      Date.parse(p.staffApprovedAt)>=Date.parse(p.acceptedAt) && Date.parse(p.startedAt)>=Date.parse(p.staffApprovedAt) &&
      (!i || Date.parse(p.startedAt)>=Date.parse(cohort[i-1].startedAt)), 'PILOT_SEQUENCE');
  }
  check(Date.parse(e.twentiethPilotAt)===Date.parse(cohort[19].startedAt),'TWENTIETH_PILOT');
  // Only the initial five evaluations must be free. Paid usage and staff
  // tests do not belong in their invited-shopper delivery totals.
  check(past(e.firstPaidInvitationAt), 'PILOT_REVIEW_SEQUENCE');
  for (const p of first) {
    check(p.freePilot === true && count(p.usableDays) && p.usableDays >= 1 &&
      count(p.delivered) && p.delivered <= 120, 'PILOT_LIMITS');
    if (p.usableDays > 14) {
      const extension = p.extension;
      check(hash(extension?.agreementSha256) && count(extension.extraDays) &&
        extension.extraDays >= p.usableDays - 14 &&
        count(extension.deliveredAtApproval) && extension.deliveredAtApproval < 120 &&
        extension.deliveredAtApproval <= p.delivered, 'PILOT_EXTENSION');
    }
    check(p.technicalPass === true && count(p.shoppers) && p.shoppers >= 20 &&
      p.delivered >= Math.max(50,p.shoppers), 'PILOT_MINIMUM');
    check(past(p.reviewedAt) && Date.parse(p.reviewedAt) >= Date.parse(p.startedAt) &&
      Date.parse(p.reviewedAt) <= Date.parse(e.firstPaidInvitationAt),
      'PILOT_REVIEW_SEQUENCE');
  }
  check(Date.parse(first[0].reviewedAt) <= Date.parse(first[1].startedAt), 'FIRST_PILOT_REVIEW');
  check(first.every(p=>Date.parse(p.reviewedAt)<=Date.parse(cohort[5].startedAt)), 'FIVE_PILOT_REVIEW');
  check(first.filter(p=>p.willingToPay === true).length >= 3,'PRICE_ACCEPTANCE');
  const cycle = e.billingCycle;
  check(past(e.twentiethPilotAt) && past(cycle?.start) && past(cycle.end) &&
    Date.parse(cycle.start) >= Date.parse(e.twentiethPilotAt) &&
    Date.parse(cycle.start) >= Date.parse(e.firstPaidInvitationAt) &&
    Date.parse(cycle.end) === nextMonth(cycle.start) &&
    cycle.reconciled === true && hash(cycle.ledgerSha256), 'BILLING_CYCLE');
  const paid = cycle.startingBrands;
  const renewed = cycle.renewedBrands;
  const startedByCycle = new Set(cohort.filter(p=>Date.parse(p.startedAt)<=Date.parse(cycle.start)).map(p=>p.brand));
  check(Array.isArray(paid) && paid.length >= 10 && unique(paid) && paid.every(id=>startedByCycle.has(id))
    && Array.isArray(renewed) && unique(renewed) && renewed.every(id=>paid.includes(id))
    && renewed.length*5 >= paid.length*4,'RETENTION');
  check(e.founderApproval === true && hash(e.approvalSha256),'FOUNDER_APPROVAL');
}

function capacity(e) {
  const jobs = e.requests;
  check(Array.isArray(jobs) && jobs.length===400 && unique(jobs.map(j=>j.id)) &&
    jobs.every(j=>hash(j.store) && typeof j.completed==='boolean') &&
    new Set(jobs.map(j=>j.store)).size===3 && jobs.filter(j=>j.completed).length >= 398,'RELIABILITY');
  // Four simultaneous client requests need not mean four simultaneous GPU renders.
  const batches = new Map();
  for (const j of jobs) {
    check(count(j.batch) && past(j.startedAt) && past(j.finishedAt) && Date.parse(j.finishedAt)>Date.parse(j.startedAt),'BURST_TIMING');
    if (!batches.has(j.batch)) batches.set(j.batch,[]);
    batches.get(j.batch).push(j);
  }
  for (const batch of batches.values()) {
    const starts = batch.map(j=>Date.parse(j.startedAt));
    const ends = batch.map(j=>Date.parse(j.finishedAt));
    check(batch.length===4 && Math.max(...starts)<Math.min(...ends),'BURST_OVERLAP');
  }
  const soak = e.soak;
  check(soak && past(soak.start) && past(soak.end) &&
    Date.parse(soak.end)-Date.parse(soak.start)>=48*3600000 && soak.uninterrupted===true &&
    hash(soak.logSha256) && hash(e.loadLogSha256) && e.loadLogSha256!==soak.logSha256,'SOAK');
  check(jobs.every(j=>Date.parse(j.finishedAt)<=Date.parse(soak.start) ||
    Date.parse(j.startedAt)>=Date.parse(soak.end)), 'SOAK_OVERLAPS_BURST');
  check(e.isolationPassed===true && e.qualityPassed===true && e.latencyPassed===true && e.vramPassed===true &&
    count(e.safeConcurrency) && e.safeConcurrency>=1,'CAPACITY');
  check(e.measuredOnStaging===true && hash(e.websiteLogSha256) && Array.isArray(e.pageTimings),'WEBSITE_SPEED');
  const required = new Set(websiteRoutes.flatMap(route=>
    ['desktop','mobile'].flatMap(device=>['cold','repeat'].map(cache=>JSON.stringify([route,device,cache])))));
  let total=0, fast=0;
  for (const row of e.pageTimings) {
    check(required.delete(JSON.stringify([row.route,row.device,row.cache])) && count(row.visits) &&
      row.visits>=20 && count(row.underOneSecond) && row.underOneSecond<=row.visits &&
      row.underOneSecond*100>=row.visits*95,'PAGE_SPEED');
    total+=row.visits;
    fast+=row.underOneSecond;
  }
  check(!required.size && total===e.standardConnectionVisits && fast===e.underOneSecond,'WEBSITE_SPEED');
  // Keep the slow network separate so fast desktop visits cannot hide a failing route.
  const slow = new Set(websiteRoutes.flatMap(route=>
    ['cold','repeat'].map(cache=>JSON.stringify([route,cache]))));
  check(Array.isArray(e.slowMobileTimings), 'SLOW_MOBILE_COVERAGE');
  for (const row of e.slowMobileTimings) {
    check(slow.delete(JSON.stringify([row.route,row.cache])) && count(row.visits) &&
      row.visits>=20 && count(row.within2500ms) && row.within2500ms<=row.visits &&
      row.within2500ms*100>=row.visits*95,'SLOW_MOBILE_SPEED');
  }
  check(!slow.size,'SLOW_MOBILE_COVERAGE');
}

function containment(e) {
  check(e.privateStaging === true && e.livePayments === false &&
    typeof e.fallbackCommit === 'string' && /^[a-f0-9]{40}$/.test(e.fallbackCommit) &&
    e.fallbackCommit !== e.releaseCommit && e.compatibilityVerified === true, 'UNSAFE_FALLBACK');
  const required = ['queueSaturation','gpuOom','workerLoss','dependencyOutage','fifo','emergencyControl'];
  check(required.every(name => e.checks?.[name] === true), 'CONTAINMENT_INCOMPLETE');
  const logs = [];
  for (const cause of ['functional','security','performance']) {
    const drill = e.rollback?.[cause];
    check(drill?.automatic === true && drill.restoredCommit === e.fallbackCommit &&
      drill.retestPassed === true && drill.recordsPreserved === true &&
      drill.manualPausePreserved === true && drill.bothAdminsNotified === true,
      'ROLLBACK_UNVERIFIED');
    logs.push(drill.logSha256);
  }
  check(unique(logs), 'ROLLBACK_LOGS');
  check(e.controls?.sharedOutage === 'hold' && e.controls.briefSlowdown === 'no-rollback' &&
    e.controls.minorDefect === 'no-rollback' && e.controls.deletionFailure === 'alert-and-retry' &&
    e.controls.unsafeFallback === 'stop-and-escalate', 'ROLLBACK_CONTROL');
}

// A valid file digest alone says nothing about the result inside the report.
// Keep the old merchant history and the isolated Oracle run distinguishable.
function auditContinuity(e) {
  check(e.privateStaging === true && e.livePayments === false, 'UNSAFE_AUDIT_SCOPE');
  for (const [site, minimumRows, minimumFactors] of [['original', 796, 2], ['isolated', 242, 8]]) {
    const report = e[site];
    check(report?.site === site && report.verifiedReadOnlyTarget === true &&
      report.continuityPassed === true, 'AUDIT_TARGET_UNVERIFIED');
    const audit = report.audit;
    check(audit?.passed === true && count(audit.rows) && audit.rows >= minimumRows &&
      audit.unverified === 0 && audit.linkBreaks === 0 && audit.firstError === null &&
      audit.malformed === 0 && audit.verified === audit.rows &&
      (site !== 'isolated' || (audit.anchorMatched === true && count(audit.minimumRows)
        && audit.minimumRows >= minimumRows && audit.rows >= audit.minimumRows)) &&
      audit.firstInvalidEntryId === null, 'AUDIT_HISTORY_UNVERIFIED');
    const mfa = report.mfa;
    check(mfa?.passed === true && mfa.aligned === true && mfa.activeKey === true &&
      count(mfa.enabled) && mfa.enabled >= minimumFactors && mfa.stored === mfa.enabled &&
      mfa.readable === mfa.enabled, 'AUDIT_MFA_UNVERIFIED');
  }
}

export function validateRollout(gate, bytes, commit) {
  if (!['audit-chain-staging','three-tenant-gpu','controlled-pilot-approval','failure-containment'].includes(gate)) return;
  const evidence = JSON.parse(bytes.toString('utf8'));
  check(evidence.releaseCommit===commit && /^[0-9a-f]{40}$/.test(commit),'WRONG_RELEASE');
  if (gate==='audit-chain-staging') auditContinuity(evidence);
  else if (gate==='three-tenant-gpu') capacity(evidence);
  else if (gate==='failure-containment') containment(evidence);
  else pilot(evidence);
}
