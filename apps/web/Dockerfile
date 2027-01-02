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
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

WORKDIR /app

COPY . .

# Next.js embeds these public origins in browser assets during the build.
ARG NEXT_PUBLIC_API_BASE_URL
ARG NEXT_PUBLIC_WEB_BASE_URL
ARG NEXT_PUBLIC_SHOPIFY_APP_INSTALL_URL
RUN cd apps/web \
    && npm ci --include=dev \
    && npm run build \
    && npm prune --omit=dev --offline --no-audit

WORKDIR /app/apps/web

FROM scratch AS runtime
COPY --from=noble /opt/noble/ /
COPY --from=noble /usr/local/bin/node /nodejs/bin/node
ENV PATH=/nodejs/bin HOME=/tmp SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt
ENTRYPOINT ["/nodejs/bin/node"]
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
WORKDIR /app/apps/web

COPY --from=build --chown=65532:65532 /app/apps/web/package.json /app/apps/web/package-lock.json ./
COPY --from=build --chown=65532:65532 /app/apps/web/node_modules ./node_modules
COPY --from=build --chown=65532:65532 /app/apps/web/.next ./.next
COPY --from=build --chown=65532:65532 /app/apps/web/public ./public
COPY --from=build --chown=65532:65532 /app/apps/web/next.config.js /app/apps/web/check-public-assets.cjs ./
COPY --from=build --chown=65532:65532 /app/apps/web/app/lib/discovery-policy.cjs ./app/lib/discovery-policy.cjs

USER nonroot
EXPOSE 3000

CMD ["node_modules/next/dist/bin/next", "start", "-H", "0.0.0.0", "-p", "3000"]
