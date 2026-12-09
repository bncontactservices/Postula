# Image du worker. Construire depuis la racine du dépôt :
#   docker build -f deploy/worker.Dockerfile -t postula-worker .
FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH

# Chromium (agent de formulaires) et polices ; le navigateur reste inactif tant que
# BROWSER_EXECUTABLE_PATH n'est pas défini.
RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium fonts-liberation ca-certificates tini \
 && rm -rf /var/lib/apt/lists/* \
 && corepack enable

WORKDIR /app

# Dépendances d'abord (couche en cache) : seuls les manifestes sont copiés.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY packages/core/package.json packages/core/package.json
RUN pnpm install --frozen-lockfile --prod --filter @postula/worker...

COPY packages/core packages/core
COPY apps/worker apps/worker

# Utilisateur sans privilèges ; /tmp reçoit le signe de vie.
RUN useradd --system --create-home --uid 10001 worker
USER worker
WORKDIR /app/apps/worker

# Sonde : le worker écrit un signe de vie toutes les ~20 s (PAYMENT_TICK_SECONDS).
HEALTHCHECK --interval=60s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "const t=Number(require('fs').readFileSync(process.env.HEARTBEAT_FILE||'/tmp/worker-heartbeat','utf8'));process.exit(Date.now()-t<180000?0:1)"

ENTRYPOINT ["/usr/bin/tini", "--"]
# Lancé sans pnpm : le système de fichiers est en lecture seule (pas de cache corepack).
CMD ["./node_modules/.bin/tsx", "src/index.ts"]
