FROM node:22-trixie-slim@sha256:2117f713a417f3aff682ac8f5bc2ebbdf1beed51f36e67ab1e0fd3866b6d2d8f AS node-binary
FROM ubuntu:24.04@sha256:541f4bc68ba6724c7bbf055e3f8e9fd1be134f690a5521a22e7904249ed82f09 AS noble
RUN apt-get update -o APT::Update::Error-Mode=any \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends openssl ca-certificates libc6 libssl3t64 libstdc++6 libgcc-s1 libatomic1 zlib1g \
    && rm -rf /var/lib/apt/lists/*
COPY deploy/scripts/assemble-ubuntu-runtime.sh /opt/assemble-ubuntu-runtime.sh
RUN sh /opt/assemble-ubuntu-runtime.sh
COPY --from=node-binary /usr/local/bin/node /usr/local/bin/node

FROM noble AS build
COPY --from=node-binary /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx

ENV NODE_ENV=production

WORKDIR /app

COPY . .

RUN cd apps/api \
    && npm ci --include=dev \
    && npx prisma generate \
    && npm run build \
    && npm prune --omit=dev --offline --no-audit

WORKDIR /app/apps/api

FROM scratch AS runtime
COPY --from=noble /opt/noble/ /
COPY --from=noble /usr/local/bin/node /nodejs/bin/node
ENV PATH=/nodejs/bin HOME=/tmp SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt
ENTRYPOINT ["/nodejs/bin/node"]
ENV NODE_ENV=production
WORKDIR /app/apps/api

COPY --from=build --chown=65532:65532 /app/apps/api/package.json /app/apps/api/package-lock.json ./
COPY --from=build --chown=65532:65532 /app/apps/api/node_modules ./node_modules
COPY --from=build --chown=65532:65532 /app/apps/api/dist ./dist
COPY --from=build --chown=65532:65532 /app/apps/api/prisma ./prisma

USER nonroot
EXPOSE 8000

CMD ["dist/bootstrap.js"]
