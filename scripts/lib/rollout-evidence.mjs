// Structured, pseudonymous operational evidence. A reviewer must still verify
// source logs, business approvals and the identity of each independent brand.
function check(value, reason) {
  if (!value) throw Error(reason);
}
const hash = v => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const unique = ids => ids.every(hash) && new Set(ids).size === ids.length;
const count = n => Number.isSafeInteger(n) && n >= 0;
const past = value => typeof value === 'string' && /Z$/.test(value) &&
  Number.isFinite(Date.parse(value)) && Date.parse(value) <= Date.now();

function pilot(e) {
  const cohort = e.pilots;
  check(Array.isArray(cohort) && cohort.length >= 20 && unique(cohort.map(p=>p.brand)), 'PILOT_COHORT');
  const first = cohort.slice(0,5);
  check(first.map(p=>p.platform).sort().join('/') === 'custom/custom/mobile/shopify/shopify','PILOT_PLATFORMS');
  for (const p of first) {
    check(p.staffApproved === true && p.technicalPass === true && count(p.shoppers) && p.shoppers >= 20 &&
      count(p.delivered) && p.delivered >= Math.max(50,p.shoppers) && p.delivered <= 120 &&
      count(p.usableDays) && p.usableDays <= 14 && p.usableDays >= 1 && hash(p.reviewSha256), 'PILOT_MINIMUM');
  }
  check(first.filter(p=>p.willingToPay === true).length >= 3,'PRICE_ACCEPTANCE');
  const cycle = e.billingCycle;
  check(past(e.twentiethPilotAt) && past(cycle?.start) && past(cycle.end) &&
    Date.parse(cycle.start) >= Date.parse(e.twentiethPilotAt) &&
    Date.parse(cycle.end)-Date.parse(cycle.start) >= 28*86400000 &&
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
  const soak = e.soak;
  check(soak && past(soak.start) && past(soak.end) &&
    Date.parse(soak.end)-Date.parse(soak.start)>=48*3600000 && soak.uninterrupted===true &&
    hash(soak.logSha256) && hash(e.loadLogSha256) && e.loadLogSha256!==soak.logSha256,'SOAK');
  check(e.isolationPassed===true && e.qualityPassed===true && e.latencyPassed===true && e.vramPassed===true &&
    count(e.safeConcurrency) && e.safeConcurrency>=1,'CAPACITY');
  check(count(e.standardConnectionVisits) && e.standardConnectionVisits>0 &&
    count(e.underOneSecond) && e.underOneSecond <= e.standardConnectionVisits &&
    e.underOneSecond*100 >= e.standardConnectionVisits*95 && e.measuredOnStaging===true, 'WEBSITE_SPEED');
}

export function validateRollout(gate, bytes, commit) {
  if (!['three-tenant-gpu','controlled-pilot-approval'].includes(gate)) return;
  const evidence = JSON.parse(bytes.toString('utf8'));
  check(evidence.releaseCommit===commit && /^[0-9a-f]{40}$/.test(commit),'WRONG_RELEASE');
  if (gate==='three-tenant-gpu') capacity(evidence);
  else pilot(evidence);
}
