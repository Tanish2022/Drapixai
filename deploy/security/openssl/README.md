# Temporary OpenSSL backport for the private API and website

This candidate carries OpenSSL's fix for CVE-2026-124709 in Debian's shared
libraries. Its Debian version is `3.5.9-1~deb13u1+drapixai1`. Both application
images keep the Node executable from their tested parent. Node 22.23.5 embeds
OpenSSL 3.5.9 and its built-in QUIC API is disabled. The package backport
covers the system libraries used by native consumers.

The input hashes correspond to Debian's archive-signed Trixie source index
and the 3.5-branch commit linked by OpenSSL. The build checks the affected
source file against upstream before and after applying the patch.
[OpenSSL fix](https://github.com/openssl/openssl/commit/f3acb0a3328046741479482c51cec815839e1b05)
· [Debian source record](https://tracker.debian.org/news/1820377/accepted-openssl-359-1deb13u1-source-into-proposed-updates/)

## Build a review candidate

Use the following commands from the repository root with Docker Desktop running
Linux containers. Choose a new evidence directory for each run. On Linux, make
the empty output directory writable by the builder's UID 65532. The input and
output directories contain only public source and locally built packages.

```powershell
$run = Join-Path (Get-Location) ("runtime/launch-evidence/openssl-review-" + [guid]::NewGuid().ToString("N"))
$inputs = Join-Path $run "inputs"
$packages = Join-Path $run "packages"
New-Item -ItemType Directory -Path $packages -Force | Out-Null
python deploy/security/openssl/fetch-sources.py $inputs
docker build --platform linux/amd64 -f deploy/security/openssl/Dockerfile.builder -t drapixai-openssl-builder:local deploy/security/openssl
docker run --rm --network none --cpus 8 --memory 5g --memory-swap 5g --pids-limit 512 --cap-drop ALL --security-opt no-new-privileges --mount "type=bind,src=$inputs,dst=/source,readonly" --mount "type=bind,src=$packages,dst=/out" drapixai-openssl-builder:local
```

Check the build exit status and the generated package checksums. For each role,
pass the original, verified edge build record and the package directory to the
overlay builder. Set `$parentRecord` to the full path of the original build's
`result.json`. It identifies the exact source revision and local Linux parent
image manifests.

```powershell
python deploy/security/openssl/build-edge-review.py --role api --parent-record $parentRecord --packages $packages --output "$run/api"
python deploy/security/openssl/build-edge-review.py --role web --parent-record $parentRecord --packages $packages --output "$run/web"
```

Keep the build information, package hashes, image records, TLS
and native application test results, and fresh vulnerability reports together.
Debian version matching may continue to flag the private revision. Record the
actual scanner result alongside source and binary evidence. The existing
release checks govern promotion.

## Return to official Debian packages

1. Check Debian's decision for Trixie using
   `python deploy/security/openssl/check-debian-fix.py`. Exit 0 returns the
   exact official revisions marked fixed and eligible for testing. Exit 1
   means none are listed. Exit 2 means the result could not be verified.
   The December 1 date in OpenSSL's advisory applies to the upstream release.
   [Debian tracker](https://security-tracker.debian.org/tracker/CVE-2026-124709)
   · [OpenSSL advisory](https://openssl-library.org/news/secadv/20261117.txt)
2. From the current approved application source, update the
   `patched-openssl` stage in `apps/api/Dockerfile` and `apps/web/Dockerfile`
   to install the chosen exact revision from the signed Debian archive.
   Install the matching legacy provider when supplied separately and record
   its inventory. Rebuild the two ordinary Dockerfiles with fresh package
   layers and the intended staging URLs. This preserves subsequent website
   and application changes and removes the private overlay from the image lineage.
3. Check that both new images contain the exact official package and provider
   files and match the intended application revision. Recheck Node's embedded
   OpenSSL and QUIC configuration separately. Repeat TLS, Prisma, browser
   and native runtime checks, and scan both final image digests with a current
   advisory database.
4. After the release checks pass, update the supervised private staging release
   to those official image digests and verify the running image IDs and health.
   Keep the preceding tested artifacts available through the cutover. Retire
   the temporary package from the active release after acceptance.
