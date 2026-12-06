"""Exercise the merchant-facing npx command against a local copy of its release."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


ROOT = Path(__file__).resolve().parents[1]
release = json.loads((ROOT / "apps/web/app/lib/storefront-installer-release.json").read_text())
archive_path = release["archivePath"]
archive = (ROOT / "apps/web/public" / archive_path.lstrip("/")).read_bytes()
requests = []


class ArchiveServer(BaseHTTPRequestHandler):
    def do_GET(self):
        requests.append(self.path)
        if self.path != archive_path:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Content-Length", str(len(archive)))
        self.end_headers()
        self.wfile.write(archive)

    def log_message(self, *args):
        pass


def exercise(origin, scratch):
    shop = scratch / "merchant shop"
    product = "app/products/[slug]/page.jsx"
    page = shop / product
    page.parent.mkdir(parents=True)
    page.write_text("""// drapixai:import
export default function Page() {
  const product = {id: 'fixture-shirt'};
  return <main>
    <button>Add to cart</button>
    {/* drapixai:try-on */}
  </main>;
}
""", encoding="utf-8")
    (shop / "package.json").write_text(json.dumps({"name": "merchant-fixture", "private": True,
                                                   "dependencies": {"next": "16.4.5"}}))
    env = dict(os.environ, npm_config_cache=str(scratch / "empty npm cache"),
               npm_config_registry=origin + "/disabled-registry/", npm_config_audit="false",
               npm_config_fund="false", npm_config_update_notifier="false")
    executable = shutil.which("npx.cmd" if os.name == "nt" else "npx")
    if not executable:
        raise RuntimeError("Install Node.js and npm to run the installer command test")
    command = [executable, "--yes", "--ignore-scripts", origin + archive_path]

    def run(*args):
        result = subprocess.run([*command, *args, "--json"], cwd=shop, env=env,
                                capture_output=True, text=True, timeout=60)
        if result.returncode:
            raise AssertionError(result.stderr + result.stdout)
        return json.loads(result.stdout)

    assert run()["status"] == "preview"
    assert not (shop / "app/_drapixai").exists()
    assert run("--apply")["status"] == "scaffolded"
    assert (shop / "app/api/drapixai-token/route.js").is_file()
    placement = ["--apply", "--page", product, "--product-field", "product.id"]
    assert run(*placement)["status"] == "wired"
    assert "<DrapixTryOn productId={product.id} />" in page.read_text(encoding="utf-8")
    assert all(item["action"] == "unchanged" for item in run(*placement)["files"])
    assert not (shop / "node_modules").exists()
    assert not (shop / "package-lock.json").exists()
    assert requests and all(request == archive_path for request in requests), requests


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 0), ArchiveServer) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            with tempfile.TemporaryDirectory() as scratch:
                exercise(f"http://127.0.0.1:{server.server_port}", Path(scratch))
        finally:
            server.shutdown()
    print("PASS: npx downloaded the website archive, previewed, installed, and wired a product page twice.")
