"""Check the shipped Nginx config on loopback with a disposable certificate."""
import http.client
import pathlib
import re
import shutil
import socket
import ssl
import subprocess
import tempfile
import time
import uuid
from contextlib import ExitStack


def run(*args):
    return subprocess.check_output(args, text=True, stderr=subprocess.STDOUT, timeout=30).strip()


# Validate only minimized review copies. Never read, rewrite or approve archives.
ACCESS_ROW = re.compile(r'\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d GET \d{3} \d+ \d+\.\d{3}')


def minimized_clock_sample(sample):
    """Fixture contract for clock review metadata, independent of the log shipper."""
    if type(sample['offset_us']) is not int or type(sample['synced']) is not bool:
        raise ValueError('Invalid clock measurement')
    return {'offset_us': sample['offset_us'], 'synced': sample['synced']}


def check_synthetic_controls():
    measurements = {'offset_us': -51, 'synced': True}
    for address in ('192.0.2.41', '2001:db8::19'):
        sample = dict(measurements, source_address=address, peer={'ip': address})
        assert minimized_clock_sample(sample) == measurements
        assert sample['source_address'] == address
        try:
            minimized_clock_sample(dict(sample, offset_us=address))
        except ValueError:
            pass
        else:
            raise AssertionError('Address accepted in a measurement field')
    print('PASS 2 synthetic clock projections and 2 invalid measurements')
    row = '2027-01-01T00:00:00+00:00 GET 200 123 0.004'
    assert ACCESS_ROW.fullmatch(row)
    for field in ('192.0.2.41', '2001:db8::19', 'synthetic-request-id-49', '/?code=private'):
        assert not ACCESS_ROW.fullmatch(f'{row} {field}')
        assert not ACCESS_ROW.fullmatch(f'{field} {row}')


def main():
    if not __debug__:
        raise RuntimeError('Assertions must be enabled')
    check_synthetic_controls()
    deploy = pathlib.Path(__file__).resolve().parents[1]
    compose = (deploy / 'docker-compose.edge.yml').read_text()
    edge = re.split(r'^  \S', compose.split('\n  nginx:', 1)[1], maxsplit=1, flags=re.M)[0]
    image = re.search(r'image: (nginxinc/\S+@sha256:[a-f0-9]{64})', edge).group(1)
    assert '/tmp:size=32m,mode=1777' in edge
    openssl = shutil.which('openssl')
    if not openssl:
        openssl = pathlib.Path(shutil.which('git')).resolve().parents[1] / 'usr/bin/openssl.exe'
    with tempfile.TemporaryDirectory() as tmp, ExitStack() as peers:
        root = pathlib.Path(tmp)
        challenge = root / 'www/.well-known/acme-challenge'
        challenge.mkdir(parents=True)
        (challenge / 'probe').write_text('probe')
        cert = root / 'fullchain.pem'
        run(openssl, 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
            '-subj', '/CN=drapixai.com', '-addext', 'subjectAltName=DNS:drapixai.com,DNS:api.drapixai.com',
            '-keyout', root / 'privkey.pem', '-out', cert)
        # The nonroot fixture process needs read access to this one-use test key.
        (root / 'privkey.pem').chmod(0o644)
        root.chmod(0o755)
        network = 'drapix-edge-test-' + uuid.uuid4().hex[:12]
        run('docker', 'network', 'create', network)
        peers.callback(run, 'docker', 'network', 'rm', network)
        backend = root / 'synthetic-backend.conf'
        backend.write_text('server { listen 3000; listen 8000; location / { return 200 "$hostname"; } }')
        for name in ('peer-a', 'peer-b'):
            peer = run('docker', 'run', '-d', '--pull=never', '--hostname', name,
                       '--network', network, '--network-alias', 'web', '--network-alias', 'api',
                       '-v', f'{backend}:/etc/nginx/conf.d/default.conf:ro', image)
            peers.callback(run, 'docker', 'rm', '-f', peer)
        cid = run('docker', 'run', '-d', '--pull=never',
                  '--network', network,
                  '--read-only', '--tmpfs', '/tmp:size=32m,mode=1777',
                  '--tmpfs', '/var/cache/nginx:size=64m,mode=0755',
                  '-v', f'{deploy / "nginx/drapixai.conf"}:/etc/nginx/conf.d/default.conf:ro',
                  '-v', f'{root}:/etc/letsencrypt/live/drapixai.com:ro',
                  '-v', f'{root / "www"}:/var/www/certbot:ro',
                  '-p', '127.0.0.1::8080', '-p', '127.0.0.1::8443', image)
        try:
            run('docker', 'exec', cid, 'nginx', '-t')
            config = run('docker', 'exec', cid, 'nginx', '-T')
            for target in ('drapixai_web', 'drapixai_api'):
                server = next(block for block in config.split('server {') if f'proxy_pass http://{target};' in block)
                assert 'client_body_temp_path /tmp/drapixai-client-body;' in server
                assert 'proxy_request_buffering off;' in server
            port = int(run('docker', 'port', cid, '8080/tcp').split(':')[-1])
            tls_port = int(run('docker', 'port', cid, '8443/tcp').split(':')[-1])
            sentinel = 'synthetic-query-must-stay-private'
            client = '192.0.2.41'
            request_id = 'synthetic-request-id-49'
            headers = f'X-Forwarded-For: {client}\r\nX-Request-ID: {request_id}\r\n'
            for path, expected in [('/.well-known/acme-challenge/probe', 200), ('/.well-known/acme-challenge/', 403), ('/pricing', 301)]:
                conn = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
                conn.request('GET', path + '?code=' + sentinel, headers={'Host': 'drapixai.com', 'X-Forwarded-For': client, 'X-Request-ID': request_id})
                response = conn.getresponse()
                assert response.status == expected, (path, response.status)
                if expected == 301:
                    assert response.getheader('Location') == 'https://drapixai.com/pricing?code=' + sentinel
                response.read()
                conn.close()
            ctx = ssl.create_default_context(cafile=str(cert))
            for host in ('api.drapixai.com', 'drapixai.com'):
                backends_seen = set()
                for _ in range(6):
                    with socket.create_connection(('127.0.0.1', tls_port), timeout=5) as tcp, ctx.wrap_socket(tcp, server_hostname=host) as tls:
                        tls.sendall(f'GET / HTTP/1.1\r\nHost: {host}\r\n{headers}Connection: close\r\n\r\n'.encode())
                        response = http.client.HTTPResponse(tls)
                        response.begin()
                        assert response.status == 200
                        backends_seen.add(response.read().decode())
                assert backends_seen == {'peer-a', 'peer-b'}, (host, backends_seen)
                for path in ('/.env', '/backup.sql'):
                    with socket.create_connection(('127.0.0.1', tls_port), timeout=5) as tcp, ctx.wrap_socket(tcp, server_hostname=host) as tls:
                        tls.sendall(f'GET {path}?code={sentinel} HTTP/1.1\r\nHost: {host}\r\n{headers}Connection: close\r\n\r\n'.encode())
                        response = http.client.HTTPResponse(tls)
                        response.begin()
                        assert response.status == 404
                        response.read()
            for _ in range(20):
                logs = run('docker', 'logs', cid)
                if logs.count('GET 404') >= 4:
                    break
                time.sleep(.1)
            assert 'GET 404' in logs and 'GET 403' in logs
            assert sentinel not in logs, 'Nginx logged the synthetic private query'
            assert client not in logs and request_id not in logs, 'Nginx retained a request identifier'
            # Require one minimized access event per request, including denials.
            # Matching the whole line also catches generated IDs and socket peer IPs.
            rows = [line for line in logs.splitlines() if ' GET ' in line]
            assert len(rows) == 19, 'Missing or duplicate synthetic access events'
            assert all(ACCESS_ROW.fullmatch(row) for row in rows), 'Unexpected fields in access log'
            print('PASS 19 minimized synthetic access events and 8 identifier injection controls')
            print('PASS Both HTTPS hosts reached both synthetic replicas; redirect, private-file denials, directory listing and log privacy passed')
        finally:
            run('docker', 'rm', '-f', cid)


if __name__ == '__main__':
    main()
