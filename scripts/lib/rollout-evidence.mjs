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
      past(p.invitedAt) && past(p.acceptedAt) && past(p.staffApprovedAt) && past(p.startedAt) &&
      Date.parse(p.acceptedAt)>=Date.parse(p.invitedAt) && Date.parse(p.acceptedAt)-Date.parse(p.invitedAt)<72*3600000 &&
      Date.parse(p.staffApprovedAt)>=Date.parse(p.acceptedAt) && Date.parse(p.startedAt)>=Date.parse(p.staffApprovedAt) &&
      (!i || Date.parse(p.startedAt)>=Date.parse(cohort[i-1].startedAt)), 'PILOT_SEQUENCE');
  }
  check(Date.parse(e.twentiethPilotAt)===Date.parse(cohort[19].startedAt),'TWENTIETH_PILOT');
  for (const p of first) {
    check(p.staffApproved === true && p.technicalPass === true && count(p.shoppers) && p.shoppers >= 20 &&
      count(p.delivered) && p.delivered >= Math.max(50,p.shoppers) && p.delivered <= 120 &&
      count(p.usableDays) && p.usableDays <= 14 && p.usableDays >= 1 && hash(p.reviewSha256), 'PILOT_MINIMUM');
  }
  check(first.filter(p=>p.willingToPay === true).length >= 3,'PRICE_ACCEPTANCE');
  const cycle = e.billingCycle;
  check(past(e.twentiethPilotAt) && past(cycle?.start) && past(cycle.end) &&
    Date.parse(cycle.start) >= Date.parse(e.twentiethPilotAt) &&
    Date.parse(cycle.end) === nextMonth(cycle.start) &&
    cycle.reconciled === true && hash(cycle.ledgerSha256), 'BILLING_CYCLE');
  const paid = cycle.startingBrands;
  const renewed = cycle.renewedBrands;
  const pilots = new Set(cohort.map(p=>p.brand));
  check(Array.isArray(paid) && paid.length >= 10 && unique(paid) && paid.every(id=>pilots.has(id))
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
}

export function validateRollout(gate, bytes, commit) {
  if (!['three-tenant-gpu','controlled-pilot-approval'].includes(gate)) return;
  const evidence = JSON.parse(bytes.toString('utf8'));
  check(evidence.releaseCommit===commit && /^[0-9a-f]{40}$/.test(commit),'WRONG_RELEASE');
  if (gate==='three-tenant-gpu') capacity(evidence);
  else pilot(evidence);
}
