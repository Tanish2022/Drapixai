import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const id = crypto.randomBytes(8).toString('hex');
const out = path.join(root, 'runtime/launch-evidence', `container-resources-${id}`);
const mirror = path.join(out, 'compose');
fs.mkdirSync(mirror, { recursive: true });
const emptyEnv = path.join(mirror, 'empty.env');
fs.writeFileSync(emptyEnv, '');
const sources = [
  'deploy/docker-compose.edge.yml', 'deploy/docker-compose.ai.yml',
  'deploy/staging/docker-compose.edge.yml', 'deploy/staging/docker-compose.ai.yml',
  'deploy/staging/docker-compose.neon-cpu.yml', 'deploy/release/standard-fashn-v15-upper-v1.env',
  'deploy/scripts/private-redis.sh', 'deploy/staging/docker-compose.workstation-cache.yml',
  'deploy/release/private-stock-fashn-v15-upper-v1.env', 'deploy/release/drap-vton-standard-v3.env',
  'deploy/staging/docker-compose.fashn-upper-edge.yml', 'deploy/staging/docker-compose.fashn-upper-ai.yml',
];
const env = Object.fromEntries(['SystemRoot', 'WINDIR', 'PATH', 'PATHEXT', 'TEMP', 'TMP', 'USERPROFILE',
  'LOCALAPPDATA', 'APPDATA', 'ProgramFiles', 'ProgramData', 'ComSpec', 'DOCKER_CONFIG']
  .filter(key => process.env[key]).map(key => [key, process.env[key]]));
Object.assign(env, {
  DRAPIXAI_REDIS_PASSWORD: 'synthetic-resource-fixture-password',
  DRAPIXAI_INTERNAL_TLS_SECRETS_DIR: mirror,
  DRAPIXAI_TRYON_INTAKE_ENABLED: '0',
  DRAPIXAI_STAGING_S3_BUCKET: 'synthetic-private-staging',
  DRAPIXAI_FASHN_RELEASE_IMAGE: `fixture.invalid/fashn-stock@sha256:${'b'.repeat(64)}`,
  ...Object.fromEntries(['API_RELEASE', 'WEB_RELEASE', 'AI_RELEASE', 'POSTGRES', 'REDIS']
    .map(role => [`DRAPIXAI_${role}_IMAGE`, `fixture.invalid/${role.toLowerCase()}@sha256:${'a'.repeat(64)}`])),
});
const report = {
  passed: false, checks: [], budgets: {}, sourceSha256: {},
  scope: 'Rendered Compose templates and bounded local cgroup/OOM fixtures; no deployment, inference or workstation performance certification',
};
const label = `drapixai.resource-fixture=${id}`;
const ownedContainers = [];
const run = (args, options = {}) => spawnSync('docker', args, {
  cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 2 * 1024 * 1024, ...options,
});
const docker = (args, options) => {
  const result = run(args, options);
  assert.equal(result.status, 0, result.error?.message || result.stderr || result.stdout);
  return result.stdout.trim();
};
const pass = message => report.checks.push(message);
function verifySharedSpool(config, volumeKey) {
  const uid = volumeKey === 'ai_transient_spool' ? 1001 : 10001;
  const spoolPath = '/dev/shm/drapixai-tryon-spool';
  const volume = config.volumes[volumeKey];
  assert.ok(volume && !volume.external, 'The AI spool must be created for this Compose project');
  assert.equal(volume.name, `${config.name}_${volumeKey}`, 'Keep staging and production spool names isolated');
  assert.equal(volume.driver, 'local');
  assert.equal(volume.driver_opts?.type, 'tmpfs');
  assert.equal(volume.driver_opts?.device, 'tmpfs');
  assert.deepEqual(volume.driver_opts.o.split(',').sort(),
    ['size=256m', 'uid=' + uid, 'gid=' + uid, 'mode=0700', 'nosuid', 'nodev', 'noexec'].sort(),
    'The shared in-memory spool must be bounded and private to the non-root AI user');

  for (const [name, service] of Object.entries(config.services)) {
    const mounts = service.volumes || [];
    const spoolMounts = mounts.filter(mount => mount.source === volumeKey || mount.target === spoolPath);
    if (name !== 'ai-api' && name !== 'ai-worker') {
      assert.equal(spoolMounts.length, 0, `${name} must not have access to shopper files`);
      continue;
    }
    assert.equal(service.environment.DRAPIXAI_TRANSIENT_SPOOL_DIR, spoolPath);
    assert.equal(spoolMounts.length, 1, `${name} must see the shared spool at its configured path`);
    const [mount] = spoolMounts;
    assert.equal(mount.type, 'volume');
    assert.equal(mount.source, volumeKey);
    assert.equal(mount.target, spoolPath);
    assert.ok(!mount.read_only, `${name} needs a writable spool`);
    assert.deepEqual(mount.volume, { nocopy: true }, `${name} must mount the same volume root without image copy-up`);
    assert.ok((uid === 10001 && !service.user) || service.user === uid + ':' + uid, `${name} must run as the image's spool owner`);
    assert.ok(!service.tmpfs?.some(item => item.split(':', 1)[0] === spoolPath),
      `${name} must not shadow the shared mount with a private tmpfs`);
  }
}

const get = port => new Promise((resolve, reject) => {
  const req = http.get({ host: '127.0.0.1', port, signal: AbortSignal.timeout(5000) }, response => {
    response.resume();
    response.on('error', reject);
    response.on('end', () => resolve(response.statusCode));
  });
  req.on('error', reject);
});
const limits = { cpus: 0.5, memory: 128 * 1024 * 1024, pids: 64 };
async function verifyRuntime() {
  const imageRef = 'node:22-trixie-slim@sha256:2117f713a417f3aff682ac8f5bc2ebbdf1beed51f36e67ab1e0fd3866b6d2d8f';
  const image = JSON.parse(docker(['image', 'inspect', imageRef]))[0];
  report.probeImageRef = imageRef;
  report.probeImage = image.Id;
  assert.equal(docker(['info', '--format', '{{.CgroupVersion}}']), '2', 'The runtime fixture requires cgroup v2');
  const createProbe = (name, code, publish = false) => {
    docker(['create', '--name', name, '--label', label, '--cpus', String(limits.cpus),
      '--memory', String(limits.memory), '--memory-swap', String(limits.memory), '--pids-limit', String(limits.pids),
      '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--user', 'node',
      ...(publish ? ['-p', '127.0.0.1::8000'] : ['--network', 'none']),
      '--entrypoint', 'node', image.Id, '-e', code]);
    ownedContainers.push(name);
  };
  const web = `drapixai-resource-web-${id}`;
  createProbe(web, String.raw`
    const fs=require('node:fs'),assert=require('node:assert/strict');
    assert.equal(fs.readFileSync('/sys/fs/cgroup/memory.max','utf8').trim(),'134217728');
    assert.equal(fs.readFileSync('/sys/fs/cgroup/memory.swap.max','utf8').trim(),'0');
    assert.equal(fs.readFileSync('/sys/fs/cgroup/pids.max','utf8').trim(),'64');
    const [quota,period]=fs.readFileSync('/sys/fs/cgroup/cpu.max','utf8').trim().split(' ').map(Number);
    assert.equal(quota/period,0.5);
    require('node:http').createServer((_req,res)=>res.end('healthy')).listen(8000,'0.0.0.0');
  `, true);
  docker(['start', web]);
  const address = docker(['port', web, '8000/tcp']);
  assert.match(address, /^127\.0\.0\.1:\d+$/);
  const port = Number(address.split(':').at(-1));
  let healthy = false;
  for (let attempt = 0; attempt < 40; attempt++) {
    if (await get(port).catch(() => 0) === 200) { healthy = true; break; }
    await delay(100);
  }
  assert.ok(healthy, 'Kernel CPU/RAM/swap/process assertions and web readiness');
  pass('Linux cgroup v2 enforces the CPU, memory, swap and process budgets');
  const offender = `drapixai-resource-oom-${id}`;
  createProbe(offender, 'Buffer.alloc(256 * 1024 * 1024, 1); setInterval(()=>{}, 1000);');
  docker(['start', offender]);
  assert.equal(docker(['wait', offender]), '137');
  const killed = JSON.parse(docker(['inspect', offender]))[0];
  assert.equal(killed.State.OOMKilled, true);
  assert.equal(await get(port), 200);
  pass('An allocation above the isolated 128 MiB cap is OOM-killed while the neighboring web fixture remains healthy');
}

try {
  for (const source of sources) {
    const bytes = fs.readFileSync(path.join(root, source));
    report.sourceSha256[source] = crypto.createHash('sha256').update(bytes).digest('hex');
    const target = path.join(mirror, source);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes);
  }
  // Use only tracked examples in the isolated render, never operator env files.
  for (const environment of ['production', 'staging']) for (const service of ['api', 'web', 'ai']) {
    const target = path.join(mirror, `deploy/env/${service}.${environment}.env`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(root, `deploy/env/${service}.${environment}.example`), target);
  }
  const render = (...files) => JSON.parse(docker(['compose', '--env-file', emptyEnv,
    ...files.flatMap(file => ['-f', path.join(mirror, file)]), 'config', '--format', 'json']));
  const documents = sources.slice(0, 4).map(file => [file, render(file)]);
  let cpuTotal = 0, memoryTotal = 0;
  for (const [file, config] of documents) {
    if (file === 'deploy/docker-compose.ai.yml') verifySharedSpool(config, 'ai_transient_spool');
    if (file === 'deploy/staging/docker-compose.ai.yml') verifySharedSpool(config, 'staging_ai_transient_spool');
    let cpus = 0, memory = 0;
    for (const [name, service] of Object.entries(config.services)) {
      if (file === 'deploy/docker-compose.ai.yml' && (name === 'ai-api' || name === 'ai-worker')) {
        const settings = service.environment;
        for (const line of fs.readFileSync(path.join(mirror, 'deploy/release/drap-vton-standard-v3.env'), 'utf8').trim().split(/\r?\n/)) {
          const [key, value] = line.split('=');
          assert.equal(settings[key], value, key);
        }
        assert.equal(settings.DRAPIXAI_TRYON_ENGINE, 'drap_vton');
        assert.equal(settings.DRAPIXAI_RELEASE_PROFILE, 'drap-vton-standard-v3');
        assert.equal(settings.DRAPIXAI_GARMENT_CACHE_VERSION, 'drap-vton-standard-v3-576x864');
        assert.equal(service.read_only, true);
        assert.equal(service.user, '1001:1001');
        assert.deepEqual(service.entrypoint, ['python','-I','-B','/opt/drapixai/guard.py']);
        assert.deepEqual(service.command, [name === 'ai-worker' ? 'worker' : 'api']);
        assert.equal(Boolean(service.gpus?.length), name === 'ai-worker');
        assert.ok(!/vtontrain|fashn-vton-1\.5/.test(JSON.stringify(service)));
        for (const dir of ['DRAP-VTON-STANDARD','DRAP-VTON-SUPPORT']) {
          const target = '/srv/drapixai/releases/' + dir;
          const m = service.volumes.find(v => v.target === target);
          assert.ok(m && m.type === 'bind' && m.read_only && m.source.replaceAll('\\','/').endsWith(target) && !m.bind?.create_host_path);
        }
      } else if (name === 'ai-api' || name === 'ai-worker') {
        assert.equal(service.environment.DRAPIXAI_TRYON_ENGINE, 'fashn_vton', file);
        assert.equal(service.environment.DRAPIXAI_RELEASE_PROFILE, 'standard-fashn-v15-upper-v1', file);
        assert.equal(service.environment.DRAPIXAI_GARMENT_CACHE_VERSION, 'fashn-v15-stock-upper-v1-1024x1365', file);
        assert.equal(service.environment.DRAPIXAI_FASHN_ENABLE_POSTPROCESS, '0', file);
      }
      assert.ok(Number(service.cpus) > 0 && Number(service.cpus) <= 12, `${file}/${name} CPU cap`);
      assert.ok(Number(service.mem_limit) >= 1024 ** 3 && Number(service.mem_limit) <= 96 * 1024 ** 3, `${file}/${name} RAM cap`);
      assert.equal(service.memswap_limit, service.mem_limit, `${file}/${name} swap disabled`);
      assert.ok(service.pids_limit >= 128 && service.pids_limit <= 1024, `${file}/${name} process cap`);
      assert.ok(service.oom_kill_disable !== true);
      if (name === 'redis') {
        const redisBytes = Number(service.environment.DRAPIXAI_REDIS_MAXMEMORY_MB) * 1024 ** 2;
        assert.ok(redisBytes > 0 && redisBytes <= service.mem_limit * 0.75, 'Redis overhead headroom');
      }
      cpus += Number(service.cpus);
      memory += Number(service.mem_limit);
    }
    report.budgets[file] = { cpus, memoryGiB: memory / 1024 ** 3 };
    cpuTotal += cpus; memoryTotal += memory;
  }
  assert.equal(cpuTotal, 33.5);
  assert.equal(memoryTotal / 1024 ** 3, 212);
  const cpuStage = render(sources[2], sources[4]);
  assert.deepEqual(Object.keys(cpuStage.services).sort(), ['api', 'redis', 'web']);
  assert.ok(Object.values(cpuStage.services).every(service => service.mem_limit && service.cpus && service.pids_limit));
  assert.equal(cpuStage.services.api.environment.DRAPIXAI_TRYON_INTAKE_ENABLED, '0');
  const apiEnv = cpuStage.services.api.environment;
  assert.equal(apiEnv.DRAPIXAI_DISABLE_STAGING_MAIL, '1');
  assert.equal(apiEnv.SMTP_HOST, '');
  assert.equal(apiEnv.DRAPIXAI_STRIPE_BILLING_ENABLED, '0');
  assert.equal(apiEnv.DRAPIXAI_STRIPE_LIVE_MODE, '0');
  assert.equal(apiEnv.DRAPIXAI_REQUIRE_NEON_STAGING, '1');
  assert.equal(apiEnv.S3_BUCKET, env.DRAPIXAI_STAGING_S3_BUCKET);
  assert.equal(apiEnv.DRAPIXAI_ALLOW_LOCAL_STORAGE_FALLBACK, '0');
  assert.equal(apiEnv.DRAPIXAI_S3_SERVER_SIDE_ENCRYPTION, 'AES256');
  assert.equal(cpuStage.services.web.environment.DRAPIXAI_API_URL, 'http://api:8000');
  assert.equal(cpuStage.services.web.environment.DRAPIXAI_PUBLIC_INDEXING, '0');
  const cpuServices = Object.values(cpuStage.services);
  report.budgets['private-cpu-first-start'] = {
    cpus: cpuServices.reduce((sum, service) => sum + Number(service.cpus), 0),
    memoryGiB: cpuServices.reduce((sum, service) => sum + Number(service.mem_limit), 0) / 1024 ** 3,
  };
  assert.deepEqual(report.budgets['private-cpu-first-start'], { cpus: 2.25, memoryGiB: 7 });
  for (const name of ['web', 'api']) {
    assert.deepEqual(cpuStage.services[name].ports.map(port => port.host_ip), ['127.0.0.1']);
  }
  assert.ok(!cpuStage.services.redis.ports);
  assert.equal(cpuStage.networks.data.internal, true);
  const gpuStage = render(sources[3], 'deploy/staging/docker-compose.workstation-cache.yml');
  verifySharedSpool(gpuStage, 'staging_ai_transient_spool');
  for (const name of ['ai-api', 'ai-worker']) {
    const service = gpuStage.services[name];
    // Only the selected model is visible to staging. A parent mount would expose other checkpoints.
    const modelRoot = '/workspace/drapixai/models';
    const modelTarget = modelRoot + '/fashn-vton-1.5';
    assert.deepEqual(service.volumes.filter(({target}) => target === modelRoot || target.startsWith(modelRoot + '/'))
      .map(({target}) => target), [modelTarget], name + ' must expose only the FASHN model directory');
    for (const [directory, target, readOnly] of [
      ['models/fashn-vton-1.5', modelTarget, true],
      ['runtime', '/workspace/drapixai/runtime', false],
      ['huggingface', '/workspace/.cache/huggingface', false],
    ]) {
      const matches = service.volumes.filter(entry => entry.target === target);
      assert.equal(matches.length, 1, name + ' requires a single mount at ' + target);
      const [mount] = matches;
      assert.equal(mount.type, 'bind');
      assert.equal(mount.source, '/data/drapixai/staging/' + directory);
      assert.ok(!mount.bind.create_host_path);
      assert.equal(Boolean(mount.read_only), readOnly);
    }
  }
  const stockGpu = render(sources[3], 'deploy/staging/docker-compose.workstation-cache.yml',
    'deploy/staging/docker-compose.fashn-upper-ai.yml');
  const stockEdgeFiles = [sources[2], sources[4], 'deploy/staging/docker-compose.fashn-upper-edge.yml'];
  const stockEdge = render(...stockEdgeFiles);
  verifySharedSpool(stockGpu, 'staging_ai_transient_spool');
  assert.deepEqual(Object.keys(stockEdge.services).sort(), ['api', 'redis', 'web']);
  assert.equal(stockEdge.services.api.environment.DRAPIXAI_TRYON_INTAKE_ENABLED, '0');
  assert.equal(stockEdge.services.api.environment.DRAPIXAI_DISABLE_STAGING_MAIL, '1');
  assert.equal(stockEdge.services.api.environment.DRAPIXAI_RAZORPAY_BILLING_ENABLED, '0');
  assert.equal(stockEdge.services.api.environment.DRAPIXAI_AI_MTLS_ENABLED, '1');
  assert.match(stockEdge.services.api.environment.DRAPIXAI_EXPECTED_STOCK_FASHN_PROFILE_SHA256, /^[0-9a-f]{64}$/);
  assert.equal(stockEdge.services.api.environment.DRAPIXAI_SDK_GENERATION_SOURCE, 'cache');
  assert.equal(stockEdge.services.api.environment.DRAPIXAI_GARMENT_APPROVAL_REQUIRED, '1');
  for (const name of ['ai-api', 'ai-worker']) {
    const service = stockGpu.services[name];
    const settings = service.environment;
    assert.equal(service.image, env.DRAPIXAI_FASHN_RELEASE_IMAGE);
    assert.equal(settings.DRAPIXAI_RELEASE_PROFILE, 'fashn-v15');
    assert.equal(settings.DRAPIXAI_TRYON_ENGINE, 'fashn_vton');
    assert.equal(settings.DRAPIXAI_WORKER_ROLE, 'upper');
    assert.equal(settings.DRAPIXAI_QUEUE_NAME, 'drapixai_staging_fashn_15_upper_v1');
    assert.equal(settings.DRAPIXAI_GARMENT_CACHE_VERSION, 'fashn-v15-stock-upper-v1-1024x1365');
    assert.equal(settings.DRAPIXAI_GARMENT_CACHE_VERSION, stockEdge.services.api.environment.DRAPIXAI_GARMENT_CACHE_VERSION);
    for (const key of ['DRAPIXAI_FASHN_ENABLE_POSTPROCESS', 'DRAPIXAI_ADAPTIVE_BATCHING', 'DRAPIXAI_ENABLE_LOWER_BODY']) {
      assert.equal(settings[key], '0');
    }
    assert.equal(settings.HF_HUB_OFFLINE, '1');
    assert.equal(settings.U2NET_HOME, settings.DRAPIXAI_FASHN_WEIGHTS_DIR + '/garment-preprocessing');
    assert.equal(settings.DRAPIXAI_FASHN_NUM_TIMESTEPS, '50');
    assert.equal(settings.DRAPIXAI_FASHN_GUIDANCE_SCALE, '1.5');
    assert.equal(settings.DRAPIXAI_MIN_QUALITY_SCORE, '0.95');
    assert.ok(!Object.hasOwn(settings, 'DRAPIXAI_CATVTON_MODEL_REVISION'));
    assert.deepEqual(service.volumes, gpuStage.services[name].volumes);
  }
  env.DRAPIXAI_TRYON_INTAKE_ENABLED = '1';
  const fixtureEdge = render(...stockEdgeFiles);
  env.DRAPIXAI_TRYON_INTAKE_ENABLED = '0';
  assert.equal(fixtureEdge.services.api.environment.DRAPIXAI_TRYON_INTAKE_ENABLED, '1');
  assert.deepEqual(fixtureEdge.services.api.ports.map(port => port.host_ip), ['127.0.0.1']);
  pass('Private stock FASHN uses the same upper SKU cache on the API and worker, with protected staging storage and opt-in intake');
  pass('Production, staging and the workstation cache override give both GPU services the same project-private tmpfs spool');
  pass('First-start gates, private ports, staging storage and workstation GPU cache mounts verified');
  pass('All production/staging services and the Neon CPU override retain CPU, RAM, swap and process limits');
  pass('Combined one-replica ceilings total 33.5 CPU equivalents and 212 GiB, with Redis overhead headroom');

  if (process.argv.includes('--compose-only')) {
    report.scope = 'Rendered Compose templates only; no containers or provider connections';
  } else {
    await verifyRuntime();
  }
  report.passed = true;
} catch (error) {
  report.failure = error.message;
  process.exitCode = 1;
} finally {
  report.ownedFixturesRemoved = true;
  for (const name of ownedContainers) {
    const inspected = run(['inspect', name]);
    if (inspected.status !== 0 || JSON.parse(inspected.stdout)[0].Config.Labels['drapixai.resource-fixture'] !== id
      || run(['rm', '-fv', name]).status !== 0) report.ownedFixturesRemoved = false;
  }
  if (!report.ownedFixturesRemoved) { report.passed = false; process.exitCode = 1; }
  report.recordedAt = new Date().toISOString();
  report.sourceSha256['scripts/verify-container-resources.mjs'] = crypto.createHash('sha256').update(fs.readFileSync(fileURLToPath(import.meta.url))).digest('hex');
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ passed: report.passed, checks: report.checks, budgets: report.budgets,
    failure: report.failure, evidence: path.relative(root, path.join(out, 'report.json')) }));
}
