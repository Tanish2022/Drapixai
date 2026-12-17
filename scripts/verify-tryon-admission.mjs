import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

assert.equal(process.argv.length, 2);

const redisImage = 'redis@sha256:e7723ff73d963f5cc6d9c4643ea3d989527a402a319239054e9472a7fb9219a2';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nonce = crypto.randomBytes(8).toString('hex');
const containerName = `drapixai-admission-cache-${nonce}`;
const ownershipLabel = `drapixai.admission-fixture=${nonce}`;
const password = crypto.randomBytes(32).toString('hex');
const evidenceDir = path.join(root, 'runtime/launch-evidence', `admission-${nonce}`);
const reportPath = path.join(evidenceDir, 'report.json');
fs.mkdirSync(evidenceDir, { recursive: true });

// Pass only the environment Docker and Node need to run the local fixture.
const allowedEnvKey = /^(path|systemroot|windir|comspec|temp|tmp|localappdata|appdata|userprofile|programfiles|programdata|pathext|docker_config)$/i;
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => allowedEnvKey.test(key)));

function run(command, args, options = {}) {
  return spawnSync(command, args, {
    cwd: root, env, encoding: 'utf8', windowsHide: true,
    timeout: 30_000, maxBuffer: 2 * 1024 * 1024, ...options,
  });
}

const docker = (args, options) => run('docker', args, options);
const redact = (value) => String(value || '').replaceAll(password, '[redacted]');

function requireSuccess(result) {
  assert.equal(result.status, 0, redact(result.error?.message || result.stderr || result.stdout));
  return result.stdout.trim();
}

async function startRedis(imageId) {
  requireSuccess(docker([
    'run', '--pull=never', '-d', '--name', containerName, '--label', ownershipLabel,
    '--memory', '128m', '--cpus', '1', '--pids-limit', '64',
    '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--user', 'redis',
    '--tmpfs', '/data:rw,noexec,nosuid,size=16m,mode=1777', '-p', '127.0.0.1::6379',
    imageId, 'redis-server', '--save', '', '--appendonly', 'no', '--requirepass', password,
  ]));

  let ready = false;
  for (let attempt = 0; attempt < 30; attempt++) {
    const ping = docker(['exec', '-e', 'REDISCLI_AUTH', containerName, 'redis-cli', 'ping'], {
      env: { ...env, REDISCLI_AUTH: password },
    });
    if (ping.status === 0 && ping.stdout.trim() === 'PONG') {
      ready = true;
      break;
    }
    await wait(200);
  }
  assert.ok(ready);

  const address = requireSuccess(docker(['port', containerName, '6379/tcp']));
  assert.match(address, /^127\.0\.0\.1:\d+$/);
  return address;
}

function runAdmissionChecks(address) {
  return run(process.execPath, [
    path.join(root, 'apps/api/node_modules/ts-node/dist/bin.js'),
    '--project', path.join(root, 'apps/api/tsconfig.json'),
    path.join(root, 'apps/api/src/scripts/tryon-admission-tests.ts'),
  ], {
    timeout: 120_000,
    env: {
      ...env, NODE_ENV: 'test', REDIS_URL: `redis://:${password}@${address}/15`,
      DRAPIXAI_ADMISSION_FIXTURE_NONCE: nonce,
    },
  });
}

function removeOwnedContainers() {
  const owned = docker(['ps', '-aq', '--filter', `label=${ownershipLabel}`]);
  if (owned.status !== 0) return false;

  // A failed docker run can still leave a container. Only remove verified IDs
  // returned by the query for this run's unique label.
  const containerIds = owned.stdout.trim().split(/\s+/).filter(Boolean);
  let allRemoved = true;
  for (const id of containerIds) {
    if (!/^[a-f0-9]{12,64}$/.test(id)) {
      allRemoved = false;
      continue;
    }
    if (docker(['rm', '-fv', id]).status !== 0) allRemoved = false;
  }
  return allRemoved;
}

const report = {
  passed: false,
  scope: 'Owned authenticated loopback Redis, actual Lua/heartbeat/dispatch/operator helpers and a real Redis process restart; synthetic work, no GPU/cloud/live DB',
  checks: [],
};

try {
  const imageInfo = requireSuccess(docker(['image', 'inspect', redisImage]));
  report.imageId = JSON.parse(imageInfo)[0].Id;
  const address = await startRedis(report.imageId);
  const result = runAdmissionChecks(address);

  // Keep partial results if the suite fails after one or more successful checks.
  fs.writeFileSync(path.join(evidenceDir, 'tests.log'), redact(result.stdout) + '\n' + redact(result.stderr));
  report.checks = result.stdout.split('\n').filter(line => line.startsWith('PASS ')).map(line => line.slice(5));
  requireSuccess(result);
  report.passed = true;
} catch (error) {
  report.failure = redact(error.message);
  process.exitCode = 1;
} finally {
  report.ownedFixtureRemoved = removeOwnedContainers();
  if (!report.ownedFixtureRemoved) {
    report.passed = false;
    process.exitCode = 1;
  }

  const sourceFiles = [
    'apps/api/src/lib/tryon-concurrency.ts',
    'apps/api/src/lib/deletion-alerts.ts',
    'apps/api/src/scripts/tryon-admission-tests.ts',
    'scripts/verify-tryon-admission.mjs',
  ];
  report.sourceSha256 = Object.fromEntries(sourceFiles.map(file => {
    const content = fs.readFileSync(path.join(root, file));
    return [file, crypto.createHash('sha256').update(content).digest('hex')];
  }));
  report.recordedAt = new Date().toISOString();
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({
    passed: report.passed,
    checks: report.checks.length,
    ownedFixtureRemoved: report.ownedFixtureRemoved,
    evidence: path.relative(root, reportPath),
    failure: report.failure,
  }));
}
