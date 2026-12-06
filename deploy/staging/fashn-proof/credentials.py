"""Build a short-lived proof PKI and private role-scoped files in memory."""

import base64
import io
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import tarfile
import tempfile


def issue_certificates(public):
    openssl = shutil.which("openssl")
    if not openssl and os.name == "nt":
        git = shutil.which("git")
        if git:
            candidate = Path(git).resolve().parents[1] / "usr/bin/openssl.exe"
            if candidate.is_file():
                openssl = str(candidate)
    if not openssl:
        raise ValueError("OpenSSL 3 (openssl executable) is required")
    certs = {}
    # Only the browser leaf and the public CA survive on the operator host.
    with tempfile.TemporaryDirectory(dir=public) as scratch:
        tmp = Path(scratch)

        def run(*args):
            subprocess.run([openssl, *args], cwd=tmp, check=True, stdout=subprocess.DEVNULL,
                           stderr=subprocess.PIPE, timeout=30)

        run("req", "-x509", "-nodes", "-newkey", "rsa:3072", "-sha256", "-days", "2",
            "-subj", "/CN=Drapix Disposable FASHN Proof CA", "-addext", "basicConstraints=critical,CA:TRUE,pathlen:0",
            "-addext", "keyUsage=critical,keyCertSign,cRLSign", "-keyout", "ca.key", "-out", "ca.crt")
        ca = (tmp / "ca.crt").read_bytes()
        (public / "ca.crt").write_bytes(ca)
        for name in ["merchant.test", "ai-gateway", "api-client", "postgres", "objects"]:
            purpose = "clientAuth" if name == "api-client" else "serverAuth"
            (tmp / "extensions").write_text(
                "basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\n"
                f"extendedKeyUsage={purpose}\nsubjectAltName=DNS:{name}\n", encoding="ascii")
            run("req", "-nodes", "-newkey", "rsa:2048", "-subj", "/CN=" + name, "-keyout", "leaf.key", "-out", "leaf.csr")
            run("x509", "-req", "-sha256", "-days", "1", "-in", "leaf.csr", "-CA", "ca.crt", "-CAkey", "ca.key",
                "-set_serial", str(secrets.randbits(120) + 1), "-extfile", "extensions", "-out", "leaf.crt")
            run("verify", "-purpose", "sslclient" if purpose == "clientAuth" else "sslserver", "-CAfile", "ca.crt", "leaf.crt")
            certs[name] = {"public.crt": (tmp / "leaf.crt").read_bytes(), "private.key": (tmp / "leaf.key").read_bytes()}
        for name, value in certs["merchant.test"].items():
            (public / name).write_bytes(value)
            os.chmod(public / name, 0o600)
    return ca, certs


def private_bundle(state):
    token = lambda: secrets.token_urlsafe(36)
    ca, cert = issue_certificates(state)
    api_pass, ai_redis, app_redis, object_pass = [token() for _ in range(4)]
    object_user = "proof" + secrets.token_hex(6)
    api = {name: token() for name in [
        "JWT_SECRET", "DRAPIXAI_AUTH_SYNC_TOKEN", "DRAPIXAI_DASHBOARD_PROXY_TOKEN", "DRAPIXAI_AI_SERVICE_TOKEN",
        "DRAPIXAI_ADMIN_TOKEN", "DRAPIXAI_STOREFRONT_TOKEN_SECRET", "DRAPIXAI_AUDIT_LOG_SECRET", "DRAPIXAI_METRICS_TOKEN"]}
    api.update({
        "DATABASE_URL": f"postgresql://drapixai_staging_api:{api_pass}@postgres:5432/drapixai_staging?"
                        "sslmode=require&sslaccept=strict&sslcert=%2Frun%2Fsecrets%2Fdrapixai-internal-ca.pem",
        "REDIS_URL": f"redis://default:{app_redis}@redis:6379/0",
        "DRAPIXAI_WEBHOOK_ENCRYPTION_KEY": base64.b64encode(secrets.token_bytes(32)).decode(),
        "DRAPIXAI_ADMIN_TOTP_SECRET": base64.b32encode(secrets.token_bytes(20)).decode(),
        "AWS_ACCESS_KEY_ID": object_user,
        "AWS_SECRET_ACCESS_KEY": object_pass,
    })
    bundle = {
        "postgres": (70, {**cert["postgres"], "postgres_password": token(), "api_database_password": api_pass}),
        "redis": (999, {"password": app_redis}), "ai-redis": (999, {"password": ai_redis}),
        "objects": (10001, {"tls/" + k: v for k, v in cert["objects"].items()}),
        "api": (65532, {"drapixai-api": json.dumps(api), "drapixai-internal-ca.pem": ca,
                        "drapixai-ai-client.crt": cert["api-client"]["public.crt"],
                        "drapixai-ai-client.key": cert["api-client"]["private.key"]}),
        "ai": (10001, {"ai.env": f"DRAPIXAI_REDIS_PASSWORD={ai_redis}\nDRAPIXAI_REDIS_URL=redis://default:{ai_redis}@ai-redis:6379/0\n"
                       + "".join(f"{k}={api[k]}\n" for k in ["DRAPIXAI_AI_SERVICE_TOKEN", "DRAPIXAI_ADMIN_TOKEN"])}),
        "ai-gateway": (101, {**cert["ai-gateway"], "ca.crt": ca}), "browser-edge": (101, cert["merchant.test"])}
    kms = base64.b64encode(secrets.token_bytes(32)).decode()
    bundle["objects"][1].update(access=object_user, password=object_pass,
                                **{"minio.env": f"MINIO_ROOT_USER={object_user}\nMINIO_ROOT_PASSWORD={object_pass}\nMINIO_KMS_SECRET_KEY=proof:{kms}\n"})
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w") as tar:
        for role, (uid, files) in bundle.items():
            for directory in [role] + ([role + "/tls"] if role == "objects" else []):
                info = tarfile.TarInfo(directory)
                info.type, info.uid, info.gid, info.mode = tarfile.DIRTYPE, uid, uid, 0o700
                tar.addfile(info)
            for name, value in files.items():
                data = value.encode() if isinstance(value, str) else value
                info = tarfile.TarInfo(role + "/" + name)
                info.uid, info.gid, info.mode, info.size = uid, uid, 0o400, len(data)
                tar.addfile(info, io.BytesIO(data))
    return buffer.getvalue()
