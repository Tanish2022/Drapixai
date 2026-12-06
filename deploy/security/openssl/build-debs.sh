#!/usr/bin/env bash
# Build inside the dedicated, network-disabled Debian builder.
# Inputs: authenticated Debian archives and upstream.patch mounted at /source.
# Mount a new, empty output directory at /out. Files are published only after verification.
set -euo pipefail
export LC_ALL=C TZ=UTC
umask 022
test "$(dpkg --print-architecture)" = amd64
test -d /out && test -w /out
test -z "$(ls -A /out)"
cd /source
sha256sum --strict --check /usr/local/share/openssl-backport-inputs.sha256

work=$(mktemp -d)
cd "$work"
# The four source hashes above were authenticated with Debian's signed archive index.
dpkg-source --no-check -x '/source/openssl_3.5.9-1~deb13u1.dsc' source
cd source
test "$(dpkg-parsechangelog -S Version)" = '3.5.9-1~deb13u1'
target=ssl/quic/quic_stream_map.c
git_blob() {
    { printf 'blob %s\0' "$(wc -c < "$1")"; cat "$1"; } | sha1sum | cut -d' ' -f1
}
test "$(git_blob "$target")" = 761b577d261c2b864c5e5134e7a10ab0e4a50a4d
# Keep the backport visible to dpkg-source, alongside Debian's original quilt patches.
patch_name=drapixai-CVE-2026-124709.patch
install -m 0644 /source/upstream.patch "debian/patches/$patch_name"
printf '%s\n' "$patch_name" >> debian/patches/series
dpkg-source --before-build .
test "$(git_blob "$target")" = c02b2d25d17c4597e942dc1d19488371751d3016

version='3.5.9-1~deb13u1+drapixai1'
cat > debian/changelog.new <<'CHANGELOG'
openssl (3.5.9-1~deb13u1+drapixai1) UNRELEASED; urgency=medium

  * Private staging build carrying the OpenSSL 3.5 upstream fix for
    CVE-2026-124709 (f3acb0a3328046741479482c51cec815839e1b05).

 -- DrapixAI Release Engineering <support@drapixai.com>  Sat, 21 Nov 2026 00:00:00 +0000

CHANGELOG
cat debian/changelog >> debian/changelog.new
mv debian/changelog.new debian/changelog
test "$(dpkg-parsechangelog -S Version)" = "$version"

# Normal digest, encryption, EVP and provider regression suites. No external endpoints.
export TESTS='test_provider test_sha test_enc test_evp'
export DEB_BUILD_OPTIONS='parallel=8 terse'
dpkg-buildpackage --build=any --unsigned-source --unsigned-changes --no-pre-clean
cd "$work"
mkdir artifacts
for pkg in libssl3t64 openssl-provider-legacy openssl; do
    deb="${pkg}_${version}_amd64.deb"
    test "$(dpkg-deb -f "$deb" Package)" = "$pkg"
    test "$(dpkg-deb -f "$deb" Version)" = "$version"
    test "$(dpkg-deb -f "$deb" Architecture)" = amd64
    install -m 0644 "$deb" artifacts/
done
install -m 0644 "openssl_${version}_amd64.buildinfo" artifacts/
cd artifacts
sha256sum ./*.deb ./*.buildinfo > SHA256SUMS
sha256sum --strict --check SHA256SUMS
cp -t /out -- ./*.deb ./*.buildinfo SHA256SUMS
