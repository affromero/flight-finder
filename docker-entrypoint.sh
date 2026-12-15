#!/bin/sh
set -e

echo "============================================"
echo "  Flight Finder — Flight Price Tracker"
echo "============================================"

# --- App mode ---
# This image IS the self-hosted distribution, so the app defaults to self-hosted.
# flight-finder.org is the only deployment that opts into hosted mode, and it does
# so by setting SELF_HOSTED=false explicitly in its compose. Exporting here (rather
# than only defaulting inline) is what makes the Next.js server process see the same
# value the entrypoint assumes. Without it, a compose that omits the var leaves the
# app in hosted mode and per-tracker edit controls hide on token-less browsers.
# Subscription CLIs (Claude Code, Codex, Antigravity) run on the host through
# Sidedoor's Host CLI Bridge (SIDEDOOR_CLI_BRIDGE_SOCKET / SIDEDOOR_CLI_BRIDGE_URL)
# rather than installing CLI binaries or copying OAuth tokens into this container.
export SELF_HOSTED="${SELF_HOSTED:-true}"
if [ "$SELF_HOSTED" = "true" ]; then
  echo "[setup] App mode: self-hosted (SELF_HOSTED=true)"
else
  echo "[setup] App mode: hosted (SELF_HOSTED=false)"
fi

# --- Auto-generate secrets if not set ---
generate_secret() {
  # 32 random bytes → 64-char hex string
  head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'
}

if [ -z "$ADMIN_SESSION_SECRET" ]; then
  export ADMIN_SESSION_SECRET
  ADMIN_SESSION_SECRET=$(generate_secret)
  echo "[setup] Generated ADMIN_SESSION_SECRET (set it in .env to persist across restarts)"
fi

if [ "$SELF_HOSTED" = "true" ] && [ -z "$CRON_SECRET" ]; then
  export CRON_SECRET
  CRON_SECRET=$(generate_secret)
  echo "[setup] Generated CRON_SECRET (set it in .env to persist across restarts)"
fi

# --- Wait for database ---
echo "[setup] Waiting for database..."
RETRIES=30
until node -e "
  const { Client } = require('pg');
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  c.connect().then(() => c.query('SELECT 1')).then(() => c.end()).then(() => process.exit(0))
    .catch(() => { try { c.end(); } catch (_e) {} process.exit(1); });
" 2>/dev/null; do
  RETRIES=$((RETRIES - 1))
  if [ "$RETRIES" -le 0 ]; then
    echo "[setup] ERROR: Could not connect to database after 30 attempts"
    exit 1
  fi
  sleep 1
done
echo "[setup] Database is ready"

echo "[setup] Preparing shared platform state..."
node /app/packages/cli/dist/index.js access prepare

# --- Run migrations ---
# Use the Prisma CLI bundled into the image (see the prismacli stage in the
# Dockerfile) instead of fetching it with npx at runtime, which round-trips the
# registry and failed when it could not resolve the CLI. Run it directly and
# honor the exit code so a failed push halts startup instead of masking the
# error behind a misleading "Schema ready".
#
# Prisma 7 notes: --skip-generate is gone (db push no longer generates), and the
# schema's datasource has no url, so we pass it with --url. We deliberately do
# NOT ship prisma.config.ts to the runtime image: loading it needs `prisma` on
# the runtime node_modules (it is a devDependency, omitted from the lean image),
# so the entrypoint drives the CLI with explicit --schema/--url flags instead.
echo "[setup] Applying database schema..."
if node /app/prisma-cli/node_modules/prisma/build/index.js db push \
     --accept-data-loss --schema=apps/web/prisma/schema.prisma --url="$DATABASE_URL"; then
  echo "[setup] Schema ready"
else
  echo "[setup] ERROR: database schema push failed" >&2
  exit 1
fi

# Relational job invariants and partial indexes are not represented by Prisma.
node /app/scripts/apply-travel-constraints.mjs

echo "[setup] Verifying shared platform state..."
node /app/packages/cli/dist/index.js access finalize

# Import-only values must not reach the long-running application process. The
# shared credential vault is the runtime source after finalization.
unset SIDEDOOR_IMPORT_ADMIN_PASSWORD SIDEDOOR_IMPORT_PASSWORD SIDEDOOR_IMPORT_MACHINE_TOKEN
unset SIDEDOOR_IMPORT_ANTHROPIC_API_KEY SIDEDOOR_IMPORT_OPENAI_API_KEY SIDEDOOR_IMPORT_GOOGLE_API_KEY

if [ "${SIDEDOOR_PREPARE_ONLY:-false}" = "true" ]; then
  access_listing="$(node /app/packages/cli/dist/index.js access list)"
  printf '%s\n' "$access_listing"
  if ! printf '%s\n' "$access_listing" | grep -q '"role": "owner"'; then
    printf 'Run flight-finder access setup locally to create the first Admin and shared password.\n'
  fi
  exit 0
fi

# --- Start the app ---
# Force internal port to 3003 — env_file can leak HOST_PORT/PORT into the
# container, which would make Next.js bind to the wrong port (e.g. 80).
# The host-side mapping (HOST_PORT:3003) expects 3003 inside the container.
if [ -n "${PORT:-}" ] && [ "$PORT" != "3003" ]; then
  echo "[setup] WARNING: PORT is set to $PORT but the container expects 3003."
  echo "[setup]   Use HOST_PORT in .env to change the external port instead."
fi
export PORT=3003
echo "[setup] Starting Flight Finder on port ${PORT}..."
exec node apps/web/server.js
