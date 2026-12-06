// Run inside a candidate container with networking disabled. /fixtures contains
// a temporary CA, its test client/server certs and the matching Debian openssl CLI.
const assert = require('node:assert/strict');
const {execFileSync, spawn} = require('node:child_process');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const tls = require('node:tls');

const fixtures = '/fixtures';
const cli = `${fixtures}/openssl`;
const read = name => fs.readFileSync(`${fixtures}/${name}.pem`);
const hash = (path, algorithm) => createHash(algorithm).update(fs.readFileSync(path)).digest('hex');

async function handshake(protocol) {
  const server = tls.createServer({
    key: read('server-key'), cert: read('server'), ca: read('ca'),
    requestCert: true, rejectUnauthorized: true, minVersion: protocol, maxVersion: protocol,
  }, socket => {
    if (socket.authorized && socket.getProtocol() === protocol) socket.write('DrapixAI TLS fixture OK\n');
    else socket.destroy();
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    const child = spawn(cli, ['s_client', '-quiet', '-no_ign_eof', '-connect', `127.0.0.1:${server.address().port}`,
      '-servername', 'candidate-server.example.test', '-verify_hostname', 'candidate-server.example.test',
      '-verify_return_error', '-CAfile', `${fixtures}/ca.pem`, '-cert', `${fixtures}/client.pem`,
      '-key', `${fixtures}/client-key.pem`, protocol === 'TLSv1.3' ? '-tls1_3' : '-tls1_2'],
    {stdio: ['pipe', 'pipe', 'pipe'], timeout: 7000});
    let stdout = '', stderr = '';
    child.stdout.on('data', data => {
      stdout += data;
      if (stdout.includes('DrapixAI TLS fixture OK\n')) child.stdin.end();
    });
    child.stderr.on('data', data => { stderr += data; });
    const code = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    assert.equal(code, 0, stderr);
    assert.equal(stdout.trim(), 'DrapixAI TLS fixture OK');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

async function main() {
  const expectedVersion = process.argv[2];
  assert.ok(expectedVersion, 'Supply the expected Debian binary version');
  assert.notEqual(process.getuid(), 0);
  const libraries = {};
  const linked = execFileSync('/lib64/ld-linux-x86-64.so.2', ['--list', cli], {encoding: 'utf8'});
  for (const name of ['libssl.so.3', 'libcrypto.so.3']) {
    const mapping = linked.split('\n').find(line => line.trim().startsWith(name + ' => '));
    assert.ok(mapping, `${name} must be loaded by the test CLI`);
    const actualPath = mapping.trim().split(/\s+/)[2];
    const expectedPath = `/usr/lib/x86_64-linux-gnu/${name}`;
    assert.equal(fs.realpathSync(actualPath), fs.realpathSync(expectedPath));
    libraries[name] = hash(actualPath, 'sha256');
  }
  for (const name of ['libssl3t64', 'openssl-provider-legacy']) {
    const record = '/var/lib/dpkg/status.d/' + name;
    const metadata = fs.readFileSync(record, 'utf8').split('\n');
    assert.ok(metadata.includes('Package: ' + name) && metadata.includes('Version: ' + expectedVersion));
    const sums = fs.readFileSync(record + '.md5sums', 'utf8').trim().split('\n');
    for (const entry of sums) {
      const [, digest, relative] = entry.match(/^([a-f0-9]{32})  (.+)$/);
      assert.equal(hash('/' + relative, 'md5'), digest, `dpkg file checksum: ${relative}`);
    }
  }
  const providers = execFileSync(cli, ['list', '-providers', '-provider', 'default', '-provider', 'legacy'], {encoding: 'utf8'});
  assert.match(providers, /^  default$/m);
  assert.match(providers, /^  legacy$/m);
  await handshake('TLSv1.2');
  await handshake('TLSv1.3');
  console.log(JSON.stringify({passed: true, expectedVersion, libraries, mutualTLS: ['TLSv1.2', 'TLSv1.3'],
    nodeVersion: process.versions.node, embeddedOpenSSL: process.versions.openssl,
    nodeSharedOpenSSL: process.config.variables.node_shared_openssl, nodeQuic: process.config.variables.openssl_quic}));
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
