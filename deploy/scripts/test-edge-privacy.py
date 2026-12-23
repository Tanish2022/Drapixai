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


def main():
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
            for path, expected in [('/.well-known/acme-challenge/probe', 200), ('/.well-known/acme-challenge/', 403), ('/pricing', 301)]:
                conn = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
                conn.request('GET', path + '?code=' + sentinel, headers={'Host': 'drapixai.com'})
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
                        tls.sendall(f'GET / HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n'.encode())
                        response = http.client.HTTPResponse(tls)
                        response.begin()
                        assert response.status == 200
                        backends_seen.add(response.read().decode())
                assert backends_seen == {'peer-a', 'peer-b'}, (host, backends_seen)
                for path in ('/.env', '/backup.sql'):
                    with socket.create_connection(('127.0.0.1', tls_port), timeout=5) as tcp, ctx.wrap_socket(tcp, server_hostname=host) as tls:
                        tls.sendall(f'GET {path}?code={sentinel} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n'.encode())
                        response = http.client.HTTPResponse(tls)
                        response.begin()
                        assert response.status == 404
                        response.read()
            for _ in range(20):
                logs = run('docker', 'logs', cid)
                if 'GET 404' in logs:
                    break
                time.sleep(.1)
            assert 'GET 404' in logs and 'GET 403' in logs
            assert sentinel not in logs, 'Nginx logged the synthetic private query'
            print('PASS Both HTTPS hosts reached both synthetic replicas; redirect, private-file denials, directory listing and log privacy passed')
        finally:
            run('docker', 'rm', '-f', cid)


if __name__ == '__main__':
    main()
