"""Render the disposable storefront proof as standard Compose JSON."""

from pathlib import Path
from uuid import NAMESPACE_URL, uuid5


HERE = Path(__file__).resolve().parent
DEPLOY = HERE.parents[1]
DATABASE = "drapixai_staging"
PROFILE = "93a662649c68b7346e192621d653a0ef3e1df6e94a66ee77ffde4af0394d8fe5"
PROXY = "nginxinc/nginx-unprivileged:1.27-alpine@sha256:65e3e85dbaed8ba248841d9d58a899b6197106c23cb0ff1a132b7bfe0547e4c0"


def bind(source, target):
    return {"type": "bind", "source": str(Path(source).resolve()), "target": target,
            "read_only": True, "bind": {"create_host_path": False}}


def secrets_mount(role):
    return {"type": "volume", "source": "secrets", "target": "/run/secrets", "read_only": True,
            "volume": {"subpath": role, "nocopy": True}}


def make_compose(project, assets, images):
    services = {}

    def service(name, image, networks, mem, cpu, **extra):
        services[name] = dict(image=image, networks=networks, mem_limit=mem, cpus=cpu,
                              pids_limit=512, restart="no", read_only=True,
                              security_opt=["no-new-privileges:true"], cap_drop=["ALL"],
                              tmpfs=["/tmp:size=128m,mode=1777"], **extra)
        return services[name]

    postgres = service("postgres", images["postgres"], ["db"], "2g", 1.5,
                       environment={"POSTGRES_USER": DATABASE, "POSTGRES_DB": DATABASE,
                                    "POSTGRES_PASSWORD_FILE": "/run/secrets/postgres_password"},
                       volumes=["pgdata:/var/lib/postgresql/data", secrets_mount("postgres"),
                                bind(HERE.parent / "provision-database-role.sh", "/proof/grants.sh")],
                       command=["postgres", "-c", "ssl=on", "-c", "ssl_cert_file=/run/secrets/public.crt",
                                "-c", "ssl_key_file=/run/secrets/private.key"],
                       healthcheck={"test": ["CMD", "pg_isready", "-U", DATABASE, "-d", DATABASE],
                                    "interval": "2s", "timeout": "3s", "retries": 60})
    # Alpine PostgreSQL runs as uid 70. Start directly as that account, with a writable data directory.
    postgres.update(user="70:70", tmpfs=["/tmp:mode=1777", "/var/run/postgresql:mode=0700,uid=70,gid=70"])
    for name, network in (("redis", "db"), ("ai-redis", "gpu")):
        redis_cmd = ["sh", "/opt/private-redis.sh"]
        item = service(name, images["redis"], [network], "512m", 0.5, user="999:999",
                       entrypoint=redis_cmd, command=["server", "/run/secrets/password"],
                       environment={"DRAPIXAI_REDIS_MAXMEMORY_MB": "256"},
                       volumes=[secrets_mount(name), bind(DEPLOY / "scripts/private-redis.sh", "/opt/private-redis.sh")],
                       healthcheck={"test": ["CMD", *redis_cmd, "health", "/run/secrets/password"],
                                    "interval": "2s", "timeout": "3s", "retries": 30})
        item["tmpfs"].append("/data:size=16m,mode=0700,uid=999,gid=999")

    obj = service("objects", images["minio"], ["db"], "2g", 1.5, user="10001:10001",
                  command=["server", "/data", "--certs-dir", "/run/secrets/tls", "--address", ":9000"],
                  volumes=[secrets_mount("objects")], environment={
                      "MINIO_BROWSER": "off", "MINIO_ROOT_USER_FILE": "/run/secrets/access",
                      "MINIO_ROOT_PASSWORD_FILE": "/run/secrets/password",
                      "MINIO_CONFIG_ENV_FILE": "/run/secrets/minio.env"})
    obj["tmpfs"].append("/data:size=1g,mode=0700,uid=10001,gid=10001")

    api_env = {
        "DRAPIXAI_PRIVATE_FASHN_PROOF": "1", "DRAPIXAI_PRIVATE_FASHN_PROOF_ID": project,
        "DRAPIXAI_ADMIN_EMAIL": "operator@merchant.test", "DRAPIXAI_ADMIN_BOOTSTRAP_ENABLED": "0",
        "DRAPIXAI_STRIPE_LIVE_MODE": "0", "DRAPIXAI_STRIPE_BILLING_ENABLED": "0",
        "DRAPIXAI_RAZORPAY_BILLING_ENABLED": "0", "DRAPIXAI_DISABLE_STAGING_MAIL": "1",
        "DRAPIXAI_SHOPIFY_ENABLED": "0", "DRAPIXAI_EMAIL_EVENTS_ENABLED": "0",
        "SMTP_HOST": "", "SMTP_USER": "", "SMTP_FROM": "", "DRAPIXAI_AWS_USE_WORKLOAD_IDENTITY": "1",
        "AWS_EC2_METADATA_DISABLED": "true", "AWS_REGION": "us-east-1",
        "S3_BUCKET": "drapixai-fashn-proof", "S3_FORCE_PATH_STYLE": "1", "S3_ENDPOINT": "https://objects:9000",
        "DRAPIXAI_TRYON_INTAKE_ENABLED": "1", "DRAPIXAI_TRYON_ADMISSION_EPOCH": str(uuid5(NAMESPACE_URL, project)),
        "DRAPIXAI_EXPECTED_STOCK_FASHN_PROFILE_SHA256": PROFILE, "DRAPIXAI_GPU_QUEUE_MONITORING_ENABLED": "1",
        "DRAPIXAI_GARMENT_CACHE_VERSION": "fashn-v15-stock-upper-v1-1024x1365",
        "DRAPIXAI_GARMENT_TARGET_WIDTH": "1024", "DRAPIXAI_GARMENT_TARGET_HEIGHT": "1365",
        "DRAPIXAI_SDK_GENERATION_SOURCE": "cache", "DRAPIXAI_SDK_PREFER_ORIGINAL_GARMENT_FOR_TRYON": "0",
        "DRAPIXAI_AUTO_REJECT_BAD_RESULTS": "1", "DRAPIXAI_EXCELLENT_LATENCY_MS": "10000",
        "DRAPIXAI_PUBLIC_API_BASE_URL": "https://merchant.test:18400",
        "DRAPIXAI_WEB_BASE_URL": "https://merchant.test:18300", "DRAPIXAI_CORS_ORIGINS": "https://merchant.test",
        "DRAPIXAI_AI_ALLOWED_HOSTS": "ai-gateway", "DRAPIXAI_AI_URL": "https://ai-gateway:8443",
    }
    service("api", images["api"], ["edge", "db", "control"], "4g", 2,
            env_file=[str(DEPLOY / "env/api.staging.example")], environment=api_env,
            volumes=[secrets_mount("api"), bind(HERE, "/proof")])
    services["api"]["tmpfs"].append("/app/apps/api/uploads:size=256m,mode=0700,uid=65532,gid=65532")
    service("web", images["web"], ["edge"], "2g", 1,
            environment={"NODE_ENV": "production", "DRAPIXAI_PUBLIC_INDEXING": "0",
                         "NEXT_PUBLIC_API_BASE_URL": "https://merchant.test:18400",
                         "NEXT_PUBLIC_WEB_BASE_URL": "https://merchant.test:18300"})
    services["web"]["tmpfs"].append("/app/apps/web/.next/cache:size=128m,mode=0700,uid=65532,gid=65532")

    for name, script in (("ai-api", "start-ai-api.sh"), ("ai-worker", "start-ai-worker.sh")):
        ai = service(name, images["ai"], ["gpu"], "12g" if name == "ai-api" else "64g", 4 if name == "ai-api" else 8,
                     env_file=[str(DEPLOY / "release/private-stock-fashn-v15-upper-v1.env")],
                     environment={"DRAPIXAI_TRANSIENT_SPOOL_DIR": "/dev/shm/drapixai-tryon-spool",
                                  "DRAPIXAI_VENV": "/opt/drapixai-venv",
                                  "DRAPIXAI_RESULT_TTL": "60", "DRAPIXAI_FAILURE_TTL": "60"},
                     volumes=[secrets_mount("ai"), "runtime:/workspace/drapixai/runtime",
                              "spool:/dev/shm/drapixai-tryon-spool",
                              bind(assets, "/workspace/drapixai/models/fashn-vton-1.5")], gpus="all",
                     entrypoint=["bash", "-ec"], command=[
                         "set -a; source /run/secrets/ai.env; set +a; exec bash deploy/runpod/" + script])
        ai.update(shm_size="4g", tmpfs=["/tmp:size=2g,mode=1777"])

    for name, role, networks in (("ai-gateway", "ai-gateway", ["control", "gpu"]),
                                 ("browser-edge", "browser-edge", ["edge", "ingress"])):
        proxy = service(name, PROXY, networks, "256m", 0.5, user="101:101",
                        entrypoint=["nginx"], command=["-c", "/proof/nginx.conf", "-g", "daemon off;"],
                        volumes=[secrets_mount(role), bind(HERE / (name + ".conf"), "/proof/nginx.conf")])
        if name == "browser-edge":
            proxy["ports"] = ["127.0.0.1:18400:18400", "127.0.0.1:18300:18300"]
    return {
        "name": project, "services": services,
        "networks": {**{n: {"internal": True} for n in ["db", "gpu", "control", "edge"]},
                     "ingress": {"driver_opts": {"com.docker.network.bridge.host_binding_ipv4": "127.0.0.1"}}},
        "volumes": {"secrets": {"name": project + "-secrets", "external": True}, "pgdata": {}, "runtime": {},
                    "spool": {"driver": "local", "driver_opts": {"type": "tmpfs", "device": "tmpfs",
                              "o": "size=256m,uid=10001,gid=10001,mode=0700,nosuid,nodev,noexec"}}},
    }
