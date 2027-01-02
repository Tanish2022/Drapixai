#!/bin/sh
# Build a shell-free Noble root from the target architecture's signed packages.
set -eu
root=/opt/noble
arch="$(dpkg --print-architecture)"
case "$arch" in amd64) triplet=x86_64-linux-gnu ;; arm64) triplet=aarch64-linux-gnu ;; *) exit 1 ;; esac
dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libc6)" ge '2.39-0ubuntu8.14'
dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libssl3t64)" ge '3.0.13-0ubuntu3.18'
test "$(dpkg-query -W -f='${Version}' openssl)" = "$(dpkg-query -W -f='${Version}' libssl3t64)"
mkdir -p "$root/etc/ssl/certs" "$root/usr/lib/$triplet" "$root/var/lib/dpkg/status.d" "$root/tmp"
chmod 1777 "$root/tmp"
ln -s usr/lib "$root/lib"
lib="/usr/lib/$triplet"
cd "$lib"
# Preserve the dynamic loader, glibc and native add-on dependencies only.
cp -a ld-linux-*.so.* libc.so.6 libm.so.6 libdl.so.2 libpthread.so.0 libresolv.so.2 \
    librt.so.1 libutil.so.1 libnss_dns.so.2 libnss_files.so.2 libgcc_s.so.1 libstdc++.so.6* \
    libatomic.so.1* libz.so.1* libssl.so.3 libcrypto.so.3 engines-3 ossl-modules "$root$lib/"
if [ "$arch" = amd64 ]; then
    mkdir -p "$root/usr/lib64"
    ln -s usr/lib64 "$root/lib64"
    ln -s "$lib/ld-linux-x86-64.so.2" "$root/usr/lib64/ld-linux-x86-64.so.2"
else
    ln -s "$lib/ld-linux-aarch64.so.1" "$root/usr/lib/ld-linux-aarch64.so.1"
fi
cp -L /etc/os-release /etc/lsb-release /etc/nsswitch.conf "$root/etc/"
cp -L /etc/ssl/certs/ca-certificates.crt "$root/etc/ssl/certs/"
cp -L /etc/ssl/openssl.cnf "$root/etc/ssl/"
printf '%s\n' 'nonroot:x:65532:65532:nonroot:/tmp:/sbin/nologin' > "$root/etc/passwd"
printf '%s\n' 'nonroot:x:65532:' > "$root/etc/group"
for pkg in base-files libc6 libgcc-s1 libstdc++6 libatomic1 zlib1g libssl3t64 openssl ca-certificates; do
    out="$root/var/lib/dpkg/status.d/$pkg"
    dpkg-query --status "$pkg" > "$out"
    md5="/var/lib/dpkg/info/$pkg:$arch.md5sums"
    if [ ! -f "$md5" ]; then md5="/var/lib/dpkg/info/$pkg.md5sums"; fi
    cp "$md5" "$out.md5sums"
    mkdir -p "$root/usr/share/doc/$pkg"
    cp -L "/usr/share/doc/$pkg/copyright" "$root/usr/share/doc/$pkg/"
done
test -s "$root/etc/ssl/certs/ca-certificates.crt"
test -s "$root/var/lib/dpkg/status.d/libssl3t64.md5sums"
grep -qx 'DISTRIB_ID=Ubuntu' "$root/etc/lsb-release"
grep -qx 'ID=ubuntu' "$root/etc/os-release"
grep -qx 'VERSION_ID="24.04"' "$root/etc/os-release"
