import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { npmInvocation } from './lib/npm-invocation.mjs';
import { reviewQuality, validatePublicQuality } from './lib/launch-quality.mjs';

const script = fileURLToPath(new URL('./launch-gate-report.mjs', import.meta.url));

test('status reads evidence without executing repository commands or creating a report', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'drapixai-status-'));
  try {
    fs.mkdirSync(path.join(cwd, 'deploy'));
    fs.writeFileSync(path.join(cwd, 'deploy/launch-gates.json'), JSON.stringify({
      repository: [{ id: 'never-run', runner: 'node', args: ['-e', "require('fs').writeFileSync('ran', '')"] }],
      releaseEvidence: [{ id: 'clean-release-commit' }, { id: 'quality-matrix' }],
    }));
    const r = spawnSync(process.execPath, [script, '--scope=status'], { cwd, encoding: 'utf8', timeout: 5000 });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Repository checks skipped: 1. Public launch NOT EVALUATED/);
    assert.match(r.stdout, /PENDING quality-matrix/);
    assert.deepEqual(fs.readdirSync(cwd), ['deploy']);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

const commit = 'c'.repeat(40);
function candidate() {
  const scope = { fineTunedPackageSha256: {} };
  const evidence = { releaseCommit: commit, reviews: {} };
  for (const [index, family] of ['tops', 'bottoms', 'one-piece'].entries()) {
    for (const mode of ['standard', 'hd']) {
      const key = `${family}-${mode}`;
      const packageSha256 = (mode === 'hd' ? 'b' : 'a').repeat(64);
      scope.fineTunedPackageSha256[key] = packageSha256;
      evidence.reviews[key] = {
        model: 'fine-tuned', packageSha256, humanReviewer: 'staff-fixture', unseen: true, rightsCleared: true,
        checks:Object.fromEntries(Array.from({length:50},(_,i)=>[
          String(index*50+i).padStart(64,'0'), i<45 ? {shown:true,garment:true,wearer:true,background:true,
            resultSha256:String(index*50+i+500).padStart(64,'0')} : {shown:false},
        ])),
        outcomes: Object.fromEntries(Array.from({ length: 50 }, (_, i) => [
          String(index * 50 + i).padStart(64, '0'), i < 45 ? 'approved' : i === 49 ? 'technical-failure' : 'withheld',
        ])),
      };
    }
  }
  return { scope, evidence };
}

test('each of six combinations needs 45/50 even when other categories pass', () => {
  const { scope, evidence } = candidate();
  reviewQuality(scope, evidence, commit);
  for (const review of Object.values(evidence.reviews)) {
    const first = Object.keys(review.outcomes)[0];
    review.outcomes[first] = 'technical-failure';
    assert.throws(() => reviewQuality(scope, evidence, commit), /BELOW_45/);
    review.outcomes[first] = 'approved';
  }
});

test('only an explicit public scope accepts a matching review, never an old summary', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'drapixai-scope-'));
  try {
    fs.mkdirSync(path.join(cwd, 'deploy/release'), { recursive: true });
    const { scope, evidence } = candidate();
    const file = path.join(cwd, 'deploy/release/launch-scope.json');
    const write = () => fs.writeFileSync(file, JSON.stringify(scope));
    const bytes = Buffer.from(JSON.stringify(evidence));
    scope.stage = 'private-staging';
    write();
    assert.throws(() => validatePublicQuality(cwd, bytes, commit), /PUBLIC_SCOPE_CLOSED/);
    scope.stage = 'public';
    write();
    assert.throws(() => validatePublicQuality(cwd, bytes, commit), /INCOMPLETE_PUBLIC_SCOPE/);
    Object.assign(scope, { markets: ['IN'], audiences: ['adults'], integrations: ['sdk'], billing: ['starter'] });
    write();
    assert.throws(() => validatePublicQuality(cwd, Buffer.from('{"passed":true}'), commit), /WRONG_RELEASE/);
    validatePublicQuality(cwd, bytes, commit);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('disabled combinations cannot be silently approved or used to cover missing reviews', () => {
  const { scope, evidence } = candidate();
  scope.fineTunedPackageSha256['tops-hd'] = null;
  assert.throws(() => reviewQuality(scope, evidence, commit), /SCOPE_MISMATCH/);
  delete evidence.reviews['tops-hd'];
  reviewQuality(scope, evidence, commit);
  delete scope.fineTunedPackageSha256['tops-hd'];
  assert.throws(() => reviewQuality(scope, evidence, commit), /INVALID_RELEASE_MATRIX/);
});

test('one unsafe preview blocks even 49 approved results, missing or swapped pairs block review', () => {
  const { scope, evidence } = candidate();
  const outcomes = evidence.reviews['tops-hd'].outcomes;
  for (const id in outcomes) outcomes[id] = 'approved';
  outcomes['0'.repeat(64)] = 'unsafe';
  assert.throws(() => reviewQuality(scope, evidence, commit), /UNSAFE_OUTCOME/);
  delete outcomes['0'.repeat(64)];
  assert.throws(() => reviewQuality(scope, evidence, commit), /INVALID_PANEL/);
  outcomes['f'.repeat(64)] = 'approved';
  assert.throws(() => reviewQuality(scope, evidence, commit), /UNMATCHED_PANELS/);
});

test('every displayed result must preserve the garment, wearer and background together',()=>{
  for(const field of ['garment','wearer','background','resultSha256']) {
    const {scope,evidence} = candidate();
    evidence.reviews['tops-hd'].checks['0'.repeat(64)][field]=false;
    assert.throws(()=>reviewQuality(scope,evidence,commit),/UNAPPROVED_PREVIEW/);
  }
  const {scope,evidence} = candidate();
  evidence.reviews['tops-hd'].checks['0'.repeat(62)+'49'].shown=true;
  assert.throws(()=>reviewQuality(scope,evidence,commit),/DELIVERY_MISMATCH/);
  evidence.reviews['bottoms-standard']=evidence.reviews['tops-standard'];
  assert.throws(()=>reviewQuality(scope,evidence,commit),/DUPLICATE_CATEGORY_PANEL/);
});

test('wrong commit, stock weights, wrong package, missing rights or reviewer fail closed', () => {
  const { scope, evidence } = candidate();
  assert.throws(() => reviewQuality(scope, evidence, 'd'.repeat(40)), /WRONG_RELEASE/);
  for (const change of [{ model: 'stock' }, { packageSha256: 'd'.repeat(64) },
    { rightsCleared: false }, { unseen: false }, { humanReviewer: ' ' }]) {
    const copy = structuredClone(evidence);
    Object.assign(copy.reviews['bottoms-hd'], change);
    assert.throws(() => reviewQuality(scope, copy, commit), /WRONG_MODEL|REVIEW_REQUIRED/);
  }
});

test('npm runs under the verifier Node and treats shell-shaped arguments as literal data', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'drapixai-npm runtime-'));
  try {
    const cli = path.join(cwd, 'npm-cli.js');
    fs.writeFileSync(cli, 'console.log(JSON.stringify({node:process.execPath,args:process.argv.slice(2)}))');
    const args = ['--prefix', 'path with spaces', 'audit', 'literal&echo=untrusted', '$(untrusted)'];
    const invocation = npmInvocation(args, { env: { DRAPIXAI_NPM_CLI: cli, PATH: '' } });
    assert.equal(invocation.command, process.execPath);
    assert.deepEqual(invocation.args, [fs.realpathSync(cli), ...args]);
    const result = spawnSync(invocation.command, invocation.args, { encoding: 'utf8', timeout: 5000, windowsHide: true });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { node: process.execPath, args });
    for (const value of ['npm-cli.js', path.join(cwd, 'missing', 'npm-cli.js'), path.join(cwd, 'other.js')]) {
      assert.throws(() => npmInvocation([], { env: { DRAPIXAI_NPM_CLI: value } }), /NPM_CLI_PATH_INVALID/);
    }
    const bin = path.join(cwd, 'bin');
    const fallback = path.join(bin, 'node_modules/npm/bin/npm-cli.js');
    fs.mkdirSync(path.dirname(fallback), { recursive: true });
    fs.writeFileSync(fallback, '// synthetic installed CLI');
    assert.equal(npmInvocation([], { env: { PATH: bin }, execPath: path.join(cwd, 'unrelated', 'node') }).args[0], fs.realpathSync(fallback));
  } finally {
    assert.equal(path.dirname(fs.realpathSync(cwd)), fs.realpathSync(os.tmpdir()));
    assert.ok(path.basename(cwd).startsWith('drapixai-npm runtime-'));
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('help and invalid options never read a project or launch a gate', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'drapixai-gate-cli-'));
  try {
    // There is deliberately no manifest here. Reaching config loading or any
    // gate process would fail this boundary, rather than touch a real project.
    for (const flag of ['--help', '-h']) {
      const result = spawnSync(process.execPath, [script, flag], { cwd, encoding: 'utf8', timeout: 5000 });
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /^Usage:/);
      assert.equal(result.stderr, '');
    }
    for (const args of [
      ['--scpoe=repository'], ['--scope=repository=ignored'], ['--scope=unknown'],
      ['--scope='], ['--evidence='], ['--scope', 'repository'],
      ['--scope=all', '--scope=repository'], ['--evidence=a', '--evidence=b'],
      ['--help', '--scope=all'], ['unexpected-positional-argument'],
    ]) {
      const result = spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8', timeout: 5000 });
      assert.equal(result.status, 2, `${args.join(' ')}: ${result.stderr}`);
      assert.match(result.stderr, /^Usage:/);
      assert.equal(result.stdout, '');
    }
    assert.deepEqual(fs.readdirSync(cwd), []);
  } finally {
    const resolved = fs.realpathSync(cwd);
    assert.equal(path.dirname(resolved), fs.realpathSync(os.tmpdir()));
    assert.ok(path.basename(resolved).startsWith('drapixai-gate-cli-'));
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});
