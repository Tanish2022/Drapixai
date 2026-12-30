import { join } from 'node:path';
import { appendFileSync } from 'node:fs';
import { reviewQuality } from '../lib/launch-quality.mjs';
import { check, checkCommit, checkProfile, checkSafety, checkQuality, digest, families, iso, jsonLine,
  modes, packages, profile, readLocal, sha, table, writeNew, bounded } from './core.mjs';

export const pairHeader = 'pair_id,family,photo_type,person_path,garment_path,person_sha256,garment_sha256,case_hash,source_ref,rights_ref,rights_sha256,person_consent,garment_rights,commercial_eval,derivative_review,valid_through,unseen_ref,unseen_sha256,unseen,cleared_by,cleared_on';
export const reviewHeader = 'pair_id,family,mode,rights_ref,case_hash,result_hash,shown,reviewer,decision,notes';
const approvals = ['person_consent','garment_rights','commercial_eval','derivative_review'];
const ref = s => typeof s === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(s)
  && !/^(unknown|pending|none|test|tbd|na|null|false|unverified)$/i.test(s);
const date = s => /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s))
  && iso(Date.parse(s)).slice(0,10) === s;
const excluded = obj => JSON.stringify(obj).normalize('NFKC').toLowerCase().replace(/[^a-z0-9]/g,'').includes('curvton');
export const caseHash = row => sha('drapixai.step3.case.v1\n' + row.person_sha256 + '\n' + row.garment_sha256 + '\n');

function verifyProof(root, row, kind) {
  const bytes = readLocal(root, kind + '/' + row[kind + '_ref'] + '.json');
  check(sha(bytes) === row[kind + '_sha256'], 'PROOF_DIGEST');
  const proof = JSON.parse(bytes.toString('utf8'));
  const keys = ['pair_id','source_ref','person_sha256','garment_sha256','case_hash',kind + '_ref',
    ...(kind === 'rights' ? [...approvals,'cleared_by','cleared_on','valid_through'] : ['unseen'])];
  check(!excluded(proof) && ref(proof?.proof_ref) && keys.every(k =>
    proof[k] === (approvals.includes(k) || k === 'unseen' ? true : row[k])), 'PROOF');
}

export function readPair(root, row) {
  const result = {};
  for (const kind of ['person','garment']) {
    const data = readLocal(root, row[kind + '_path'], 64 * 1024 * 1024);
    check(data.subarray(0,8).toString('hex') === '89504e470d0a1a0a' &&
      sha(data) === row[kind + '_sha256'], 'IMAGE');
    result[kind] = data;
  }
  return result;
}

export function loadPairs(root) {
  const raw = readLocal(root, 'pairs-150.csv');
  const pairs = table(raw, pairHeader, 150);
  const today = iso(Date.now()).slice(0,10);
  const seen = new Set();
  for (const [i, row] of pairs.entries()) {
    const family = families[Math.floor(i/50)];
    const id = 'TBO'[Math.floor(i/50)] + String(i%50+1).padStart(3,'0');
    const path = 'inputs/' + family + '/' + id + '/';
    check(row.family === family && row.pair_id === id && row.person_path === path + 'person.png'
      && row.garment_path === path + 'garment.png' && ['flat-lay','model'].includes(row.photo_type), 'PAIR_SLOT');
    check(!excluded(row) && [row.source_ref,row.rights_ref,row.unseen_ref,row.cleared_by].every(ref)
      && [...approvals, 'unseen'].every(k => row[k] === 'true')
      && date(row.cleared_on) && row.cleared_on <= today && (row.valid_through === 'perpetual'
      || (date(row.valid_through) && row.valid_through >= today)), 'RIGHTS');
    check([row.person_sha256,row.garment_sha256].every(digest) && row.person_sha256 !== row.garment_sha256
      && row.case_hash === caseHash(row) && !seen.has(row.case_hash), 'CASE');
    seen.add(row.case_hash);
    verifyProof(root, row, 'rights');
    verifyProof(root, row, 'unseen');
    readPair(root, row);
    Object.freeze(row);
  }
  return { pairs, manifestSha256: sha(raw) };
}

export async function runMatrix({ root, out, commit, adapter }) {
  checkCommit(commit);
  const { pairs, manifestSha256 } = loadPairs(root);
  // Require an independent human-approved freeze, including source lineage and licence review.
  check(adapter.approvedManifestSha256 === manifestSha256, 'UNAPPROVED_SET');
  const log = join(out,'attempts.jsonl');
  writeNew(log,'');
  const csv = [reviewHeader];
  for (const row of pairs) {
    for (const mode of modes) {
      const expected = profile(row.family, mode, parseInt(row.case_hash.slice(0,8),16));
      const bytes = readPair(root, row);
      const item = { pair_id:row.pair_id, family:row.family, mode, rights_ref:row.rights_ref,
        case_hash:row.case_hash, result_hash:'', releaseCommit:commit, manifestSha256,
        packageSha256:expected.packageSha256, seed:expected.seed, status:'aborted' };
      try {
        const result = await bounded(signal => adapter.render({
          ...bytes, profile: expected, photoType: row.photo_type, caseHash: row.case_hash, signal,
        }), 120000);
        checkProfile(result, expected);
        check(result.safe === true && ['rendered','technical-failure','withheld'].includes(result.status), 'SAFETY');
        if (result.status === 'rendered') {
          checkSafety(result);
          checkQuality(result);
          check(Buffer.isBuffer(result.bytes) && result.bytes.length > 0, 'RESULT');
          item.result_hash = sha(result.bytes);
        } else {
          check(result.bytes == null && result.shown === false, 'WITHHELD');
        }
        item.status=result.status;
      } finally {
        // Preserve interrupted attempts without storing bytes or adapter error text.
        appendFileSync(log,jsonLine(item),{flush:true});
      }
      csv.push([row.pair_id,row.family,mode,row.rights_ref,row.case_hash,item.result_hash,'','','',''].join(','));
    }
  }
  writeNew(join(out,'review-300.csv'), csv.join('\r\n') + '\r\n');
  return { releaseCommit:commit, manifestSha256, attempts:csv.length-1, humanReview:'pending' };
}

// Post-review only. Check all six panels, including those kept closed. Never synthesize a human decision.
export function checkHumanReview(attempts, evidence, commit, scope) {
  checkCommit(commit);
  reviewQuality(scope, evidence, commit);
  check(attempts.length === 300, 'COUNT');
  const panels = { ...evidence.excludedReviews, ...evidence.reviews };
  const seen = new Set();
  for (const item of attempts) {
    const cell = item.family + '-' + item.mode;
    const panel = panels[cell];
    const id = item.case_hash;
    check(panel && panel.packageSha256 === packages[item.mode] && item.packageSha256 === panel.packageSha256 &&
      item.releaseCommit === commit && digest(item.manifestSha256) && item.manifestSha256 === attempts[0].manifestSha256 &&
      !seen.has(cell + id) && Object.hasOwn(panel.outcomes,id), 'ATTEMPT_BINDING');
    seen.add(cell + id);
    const decision = panel.outcomes[id];
    check(decision !== 'unsafe' && (item.status === 'rendered'
      ? digest(item.result_hash) && panel.checks[id].resultSha256 === item.result_hash &&
        ['approved','withheld'].includes(decision)
      : ['technical-failure','withheld'].includes(item.status) && item.status === decision && !item.result_hash),
    'REVIEW_DECISION');
  }
  check(Object.keys(panels).length === 6 && Object.values(panels).every(p =>
    Object.values(p.outcomes).filter(v => v === 'approved').length >= 45), 'CELL_THRESHOLD');
}
