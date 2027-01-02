import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = process.cwd();
const evidenceRoot = path.join(root, 'runtime', 'launch-evidence');
fs.mkdirSync(evidenceRoot, { recursive: true });
const work = fs.mkdtempSync(path.join(evidenceRoot, 'docker-context-'));
const context = path.join(work, 'context');
const output = path.join(work, 'export');
fs.mkdirSync(context);

// Synthetic files only: never copy a real credential, customer asset or weight.
const excluded = [
  'marketing/16-seven-day-acquisition-plan-2026-12-16.md', 'marketing/private/prospects.csv',
  '.env', 'apps/api/.env', 'apps/web/.env.production',
  'deploy/env/api.production.env', 'deploy/env/api.staging.env', 'deploy/env/edge-control/mode', 'deploy/env/.rollback-test',
  'deploy/env/api.sandbox.env', 'deploy/env/web.staging.env',
  'deploy/staging/private/drapixai-api.json',
  'deploy/staging/private/operator.example', 'deploy/private/production.json',
  'deploy/staging/certification.env', 'deploy/staging/.images.env',
  'deploy/workstation/private/server.key', 'deploy/workstation/private/ca.pem',
  'nested/credential.p12', 'nested/credential.pfx', 'nested/.ssh/id_ed25519',
  'models/fashn-vton-1.5/model.safetensors', 'nested/weights.safetensors',
  'drapixai_ai/.hf_cache/token', 'drapixai_ai/garments/customer.png',
  'drapixai_ai/runtime/person.png', 'drapixai_ai/outputs/preview.png',
  'drapixai_ai/third_party/CatVTON/.git/config',
  'drapixai_ai/third_party/CatVTON/model/pipeline.py', 'drapixai_ai/engines/catvton.py',
  'runtime/person.png', 'uploads/person.png', 'apps/api/uploads/person.png',
  'logs/request.log', 'node_modules/dependency/index.js',
  'output/merchant-onboarding/private-screenshot.jpg', 'outputs/private-preview.png',
  'nested/outputs/private-preview.png', 'apps/web/.next-review/server/private.js',
  'apps/web/node_modules/dependency/index.js', 'apps/web/.next/server.js',
  'runpod_test.env', 'drapixai_runpod_test.tar',
];
const standardRetained = [
  'apps/api/package.json', 'apps/api/package-lock.json', 'apps/api/src/bootstrap.ts',
  'apps/web/public/approved-tryon.png', 'apps/web/app/page.tsx',
  'drapixai_ai/engines/fashn_vton.py', 'drapixai_ai/requirements.fashn-stock.txt',
  'deploy/release/standard-fashn-v15-upper-v1.env', 'deploy/runpod/start-ai-api.sh',
  'deploy/env/api.staging.example', 'deploy/staging/certification.env.example',
  'deploy/staging/.images.env.example', 'apps/api/.env.example',
];
const stockFashn = process.argv.includes('--fashn-stock');
const retained = stockFashn ? [
  'drapixai_ai/__init__.py', 'drapixai_ai/requirements.fashn-stock.txt',
  'drapixai_ai/requirements.lower-body-models.txt', 'drapixai_ai/engines/base.py',
  'drapixai_ai/engines/fashn_vton.py', 'drapixai_ai/services/output_safety.py',
  'drapixai_ai/api/ai_server.py', 'drapixai_ai/worker/gpu_worker.py',
  'deploy/runpod/start-ai-api.sh', 'deploy/runpod/start-ai-worker.sh', 'deploy/runpod/common.sh',
] : standardRetained;
if (stockFashn) {
  excluded.push(...standardRetained.filter(file => !retained.includes(file)),
    'drapixai_ai/services/unapproved-image.png', 'drapixai_ai/services/private/credentials.py',
    'drapixai_ai/scripts/download_catvton.py', 'deploy/runpod/operator-command.sh');
}
const ignorePath = stockFashn ? 'drapixai_ai/docker/Dockerfile.fashn-stock.dockerignore' : '.dockerignore';
const ignore = fs.readFileSync(path.join(root, ignorePath));
fs.writeFileSync(path.join(context, '.dockerignore'), ignore);
fs.writeFileSync(path.join(context, 'Dockerfile'), 'FROM scratch\nCOPY . /context/\n');
for (const filename of [...excluded, ...retained]) {
  const target = path.join(context, filename);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, 'SYNTHETIC_BUILD_CONTEXT_PROBE\n');
}

let failure = null;
let leaked = [];
let missing = [];
let workspaceInventory = null;
try {
  for (const dockerfile of ['apps/api/Dockerfile', 'apps/web/Dockerfile']) {
    assert.equal(fs.existsSync(path.join(root, `${dockerfile}.dockerignore`)), false,
      `Dockerfile-specific ignore rules require their own context certification: ${dockerfile}.dockerignore`);
  }
  // Docker's own matcher is authoritative; there is no custom glob emulation.
  const build = spawnSync('docker', [
    'buildx', 'build', '--network=none', '--no-cache',
    '--output', `type=local,dest=${output}`, context,
  ], { cwd: root, encoding: 'utf8', timeout: 120_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
  assert.equal(build.status, 0, `Synthetic Docker context build failed: ${build.error?.code || build.stderr?.slice(-1500)}`);
  leaked = excluded.filter((filename) => fs.existsSync(path.join(output, 'context', filename)));
  missing = retained.filter((filename) => !fs.existsSync(path.join(output, 'context', filename)));
  assert.deepEqual(leaked, [], `Sensitive paths reached COPY context: ${leaked.join(', ')}`);
  assert.deepEqual(missing, [], `Required application/profile paths were excluded: ${missing.join(', ')}`);
  if (stockFashn) {
    // Mount the actual source read-only; export only an inventory digest and count.
    const probe = path.join(context, 'Dockerfile.inventory');
    fs.writeFileSync(probe + '.dockerignore', ignore);
    fs.writeFileSync(probe, [
      'FROM python:3.12-slim-bookworm@sha256:34386ef0cb081344d7ec1c103ba398e6e9f64e9ab3a1509accc92a4e24a07258 AS inventory',
      'RUN --mount=type=bind,target=/source cd /source && find . -type f -printf "%P\\n" | LC_ALL=C sort > /paths && sha256sum /paths > /digest && wc -l < /paths > /count',
      'FROM scratch', 'COPY --from=inventory /digest /count /', '',
    ].join('\n'));
    const actual = spawnSync('docker', ['buildx', 'build', '--network=none', '--no-cache',
      '--output', `type=local,dest=${output}`, '-f', probe, root],
    { cwd: root, encoding: 'utf8', timeout: 120_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
    assert.equal(actual.status, 0, `Workspace inventory failed: ${actual.error?.code || actual.stderr?.slice(-1500)}`);
    const allowed = [];
    for (const rule of ignore.toString().split(/\r?\n/).filter(line => line.startsWith('!'))) {
      const relative = rule.slice(1);
      if (relative.endsWith('/*.py')) {
        const directory = path.posix.dirname(relative);
        for (const file of fs.readdirSync(path.join(root, directory), { withFileTypes: true })) {
          if (file.isFile() && file.name.endsWith('.py')) allowed.push(directory + '/' + file.name);
        }
      } else {
        assert.ok(!relative.includes('*') && fs.statSync(path.join(root, relative)).isFile());
        allowed.push(relative);
      }
    }
    const expected = crypto.createHash('sha256').update([...new Set(allowed)].sort().join('\n') + '\n').digest('hex');
    workspaceInventory = {
      sha256: fs.readFileSync(path.join(output, 'digest'), 'utf8').split(' ')[0],
      files: Number(fs.readFileSync(path.join(output, 'count'), 'utf8').trim()),
    };
    assert.equal(workspaceInventory.sha256, expected, 'Workspace context contains files outside the source allowlist or omits required files');
    assert.equal(workspaceInventory.files, new Set(allowed).size);
  }
} catch (error) {
  failure = error instanceof Error ? error.message : String(error);
} finally {
  for (const directory of [context, output]) {
    if (!fs.existsSync(directory)) continue;
    const relative = path.relative(fs.realpathSync(work), fs.realpathSync(directory));
    assert.ok(relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
    fs.rmSync(directory, { recursive: true, force: true });
  }
}
const git = (args) => spawnSync('git', args, { encoding: 'utf8', windowsHide: true });
const head = git(['rev-parse', 'HEAD']);
const status = git(['status', '--porcelain']);
const report = {
  scope: stockFashn ? 'synthetic-context-and-actual-stock-source-inventory' : 'synthetic-docker-build-context-not-production-image-scan',
  ignorePath,
  passed: !failure, releaseCommit: head.status === 0 ? head.stdout.trim() : null,
  dirtyEntries: status.status === 0 ? status.stdout.split(/\r?\n/).filter(Boolean).length : null,
  generatedAt: new Date().toISOString(),
  dockerignoreSha256: crypto.createHash('sha256').update(ignore).digest('hex'),
  excludedProbeCount: excluded.length, retainedProbeCount: retained.length,
  leakedPaths: leaked, missingPaths: missing, workspaceInventory, failure,
};
const reportPath = path.join(work, 'report.json');
fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
console.log(`Evidence: ${path.relative(root, reportPath)}`);
if (failure) process.exitCode = 1;
