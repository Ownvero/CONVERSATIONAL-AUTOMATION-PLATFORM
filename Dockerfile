FROM node:24-bookworm-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0
WORKDIR /app
RUN --mount=type=bind,source=.,target=/source,readwrite \
    --mount=type=secret,id=proxy_ca,required=false \
    set -eu; cd /source; \
    if [ -s /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi; \
    npm ci --include=dev --no-fund --no-audit --cache /source/.npm-cache; \
    OWNVERO_STANDALONE=1 npm run build; \
    node scripts/pack-runtime.mjs /app; chmod -R a+rX /app
USER node
EXPOSE 3000
CMD ["node","web/server.js"]
