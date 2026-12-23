"""Exercise both host includes with temporary TLS and loopback-only upstreams."""
import http.client
import http.server
import os
from pathlib import Path
import re
import shutil
import socket
import ssl
import subprocess
import tempfile
import threading
import unittest

NGINX = "nginx@sha256:a8b39bd9cf0f83869a2162827a0caf6137ddf759d50a171451b335cecc87d236"
PYTHON = "python@sha256:34386ef0cb081344d7ec1c103ba398e6e9f64e9ab3a1509accc92a4e24a07258"
API = "staging-api.drapixai.com"
WEB = "staging.drapixai.com"
INTERNAL = "drapixai-api.staging.internal"
LB = "127.83.0.67"
FRONT = "127.83.0.37"
BODY = b'{ "amount" : 7,\r\n  "unit": "INR" }\n'


class Upstream(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", "0")))
        self.server.last = (self.path, self.headers, body)
        self.send_response(self.server.status)
        self.end_headers()

    do_POST = do_GET

    def log_message(self, *_):
        pass


class ProxyChecks(unittest.TestCase):
    def setUp(self):
        for server in services.values():
            server.status, server.last = 200, None

    def request(self, host, path, *, source=LB, sni=None, authority=None, body=None, expected=200):
        # A numeric server_hostname verifies the IP SAN without sending SNI.
        address = "127.83.0.4" if host == API else FRONT
        headers = {
            "Host": authority or host, "X-Forwarded-Proto": "http", "X-Forwarded-Port": "80",
            "X-Forwarded-Host": "wrong.invalid", "Forwarded": "host=wrong.invalid",
            "X-Forwarded-For": f"{LB}, 192.0.2.8", "X-Real-IP": LB,
            "X-Shopify-Hmac-Sha256": "fixture", "X-Shopify-Topic": "shop/redact",
            "x-razorpay-signature": "fixture-signature",
        }
        with socket.create_connection((address, 443), 5, (source, 0)) as raw:
            with trust.wrap_socket(raw, server_hostname=sni or host) as conn:
                client = http.client.HTTPConnection(host)
                client.sock = conn
                client.request("GET" if body is None else "POST", path, body, headers)
                with client.getresponse() as response:
                    self.assertEqual(response.status, expected, (source, host, path))
        if expected in (403, 405, 421):
            self.assertIsNone(services[host].last)
            return
        target, forwarded, received = services[host].last
        self.assertEqual((target, received), (path, body or b""))
        self.assertEqual(forwarded["Host"], host)
        self.assertEqual(forwarded["X-Forwarded-Host"], host)
        self.assertEqual(forwarded["X-Forwarded-Proto"], "https")
        self.assertEqual(forwarded["X-Forwarded-Port"], "443")
        self.assertIsNone(forwarded["Forwarded"])
        self.assertEqual(forwarded["X-Forwarded-For"], FRONT if source == FRONT else "192.0.2.8")
        for key in ("X-Shopify-Hmac-Sha256", "X-Shopify-Topic", "x-razorpay-signature"):
            self.assertEqual(forwarded[key], headers[key])

    def test_webhooks_and_oauth(self):
        self.request(API, "/fixture?x=%2F", body=BODY)
        self.request(WEB, "/api/auth/callback/google", authority=WEB + ":443")

    def test_frontend_to_api(self):
        self.request(API, "/ready", source=FRONT)
        self.request(API, "/ready", source=FRONT, sni=INTERNAL, authority=INTERNAL)

    def test_real_health_and_failure_propagation(self):
        for host, path, ip in [(API, "/health", "10.83.0.4"), (WEB, "/api/health", "10.83.0.37")]:
            self.request(host, path, sni=ip, authority=ip + ":443")
            services[host].status = 503
            self.request(host, path, sni=ip, expected=503)

    def test_disallowed_peers_even_with_spoofed_headers(self):
        for host, path in [(API, "/health"), (WEB, "/api/health")]:
            for source in ("127.83.0.63", "127.83.0.128", "127.0.0.1"):
                self.request(host, path, source=source, expected=403)
        self.request(WEB, "/", source=FRONT, expected=403)

    def test_ip_host_only_for_probes_and_unknown_authority_denied(self):
        for host, path, ip in [(API, "/health", "10.83.0.4"), (WEB, "/api/health", "10.83.0.37")]:
            self.request(host, "/", sni=ip, authority=ip, expected=421)
            self.request(host, path, authority=host + ".invalid", expected=421)
            # The fixture leaf covers both names. The proxy must still reject
            # cross-service SNI even after the client has verified the leaf.
            self.request(host, path, sni=WEB if host == API else API, expected=421)
            self.request(host, path, body=BODY, expected=405)

    def test_untrusted_hostname(self):
        with self.assertRaises(ssl.SSLCertVerificationError):
            self.request(WEB, "/", sni="wrong.invalid")
        self.assertIsNone(services[WEB].last)


def docker(*args, **kwargs):
    return subprocess.run(["docker", *args], check=True, **kwargs)


def offline():
    endpoint = os.environ.get("DOCKER_HOST") or docker(
        "context", "inspect", "--format", "{{.Endpoints.docker.Host}}",
        stdout=subprocess.PIPE, text=True).stdout.strip()
    if not endpoint.startswith(("npipe://", "unix:///")):
        raise RuntimeError("A local Docker engine is required")
    root = Path(__file__).resolve().parent
    with tempfile.TemporaryDirectory() as directory:
        temp = Path(directory)
        openssl = shutil.which("openssl")
        if not openssl and os.name == "nt":
            openssl = Path(shutil.which("git")).parents[1] / "usr/bin/openssl.exe"
        subprocess.run([openssl, "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                        "-subj", "/CN=local-fixture", "-keyout", "server.key", "-out", "fullchain.pem",
                        "-addext", f"subjectAltName=DNS:{API},DNS:{WEB},DNS:{INTERNAL},IP:10.83.0.4,IP:10.83.0.37"],
                       cwd=temp, check=True, stderr=subprocess.DEVNULL)
        base = ["run", "--pull=never", "--rm", "--read-only", "--security-opt=no-new-privileges",
                "--cap-drop=ALL", "--tmpfs", "/tmp:rw,noexec,nosuid,mode=1777"]
        uid = os.getuid() if hasattr(os, "getuid") else 101
        if uid == 0:
            uid = 101
            os.chown(temp / "server.key", uid, -1)
        nginx = [*base, "--network=none", f"--user={uid}:{uid}",
                 "-v", f"{temp}:/etc/drapixai/private-https:ro", "--entrypoint=nginx"]
        includes = "\n".join((root / f"oracle-{role}-https.conf").read_text(encoding="utf8")
                             for role in ("backend", "frontend"))
        config = temp / "nginx.conf"
        header = ("pid /tmp/nginx.pid; events {} http { client_body_temp_path /tmp/body; "
                  "proxy_temp_path /tmp/proxy; fastcgi_temp_path /tmp/fastcgi; uwsgi_temp_path /tmp/uwsgi; "
                  "scgi_temp_path /tmp/scgi;\n")
        options = [NGINX, "-c", "/etc/drapixai/private-https/nginx.conf"]
        config.write_text(header + includes + "\n}", encoding="utf8")
        # nginx -t also calls bind(). Allow nonlocal addresses only in this
        # network-less syntax container, which never serves any requests.
        docker(*nginx, "--sysctl=net.ipv4.ip_nonlocal_bind=1", *options, "-t")
        # Replace only socket and ACL addresses. Preserve real Host, SAN and path checks.
        includes = includes.replace("10.83.0.64/26", "127.83.0.64/26")
        includes = includes.replace("10.83.0.37/32", "127.83.0.37/32").replace("listen 10.83.", "listen 127.83.")
        config.write_text(header + includes + "\n}", encoding="utf8")
        cid = docker(*nginx, "-d", *options, "-g", "daemon off;", stdout=subprocess.PIPE, text=True).stdout.strip()
        if not re.fullmatch("[a-f0-9]{64}", cid):
            raise RuntimeError("Missing test container ID")
        try:
            docker(*base, "--network=container:" + cid, "--user=65534:65534", "-i",
                   "-v", f"{temp / 'fullchain.pem'}:/trust.pem:ro", PYTHON, "python", "-",
                   input=Path(__file__).read_bytes())
        finally:
            docker("rm", "-f", cid, stdout=subprocess.DEVNULL)


if __name__ == "__main__":
    if __file__ == "<stdin>":
        trust = ssl.create_default_context(cafile="/trust.pem")
        services = {name: http.server.HTTPServer(("127.0.0.1", port), Upstream)
                    for name, port in [(API, 18000), (WEB, 13000)]}
        for upstream in services.values():
            threading.Thread(target=upstream.serve_forever, daemon=True).start()
        unittest.main(verbosity=2)
    else:
        offline()
