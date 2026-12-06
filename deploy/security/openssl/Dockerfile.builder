FROM debian:trixie-slim@sha256:a29215f6a35e51e22adffa17f89e9d2ef06214e64a2bad10d765c46aea49f11f

# Only this step uses the package mirror. The package build runs offline.
RUN apt-get -o Acquire::Retries=2 update \
    && apt-get -o Acquire::Retries=2 install -y --no-install-recommends \
       build-essential debhelper dpkg-dev fakeroot libzstd-dev patch xz-utils zlib1g-dev \
    && rm -rf /var/lib/apt/lists/*

COPY build-debs.sh /usr/local/bin/build-debs.sh
COPY inputs.sha256 /usr/local/share/openssl-backport-inputs.sha256
USER 65532:65532
WORKDIR /tmp
ENTRYPOINT ["/bin/bash", "/usr/local/bin/build-debs.sh"]
