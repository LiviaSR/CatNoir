#!/usr/bin/env bash
# Deploy CatNoir static site from your local machine.
#
#   1. cp deploy.env.example deploy.env   # once, edit with your server paths
#   2. ./deploy.sh                        # build locally → upload via SSH/rsync
#
# Other modes:
#   ./deploy.sh --local-only   # build + stage in ./public/ (smoke test, no upload)
#   ./deploy.sh --help

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

MODE="remote"
STAGING="$ROOT/.deploy-staging"

# Defaults (override in deploy.env)
: "${DEPLOY_SSH:=}"
: "${DEPLOY_TARGET:=}"
: "${DEPLOY_RSYNC_OPTS:=-avz}"

if [[ -f "$ROOT/deploy.env" ]]; then
  # shellcheck source=/dev/null
  source "$ROOT/deploy.env"
fi

usage() {
  cat <<'EOF'
Usage: ./deploy.sh [OPTION]

  (no args)       Build locally and upload to the server via SSH/rsync
  --local-only    Build and assemble ./public/ locally (no upload)
  --help          Show this help

Configuration: copy deploy.env.example → deploy.env

Required variables (for default upload mode):
  DEPLOY_SSH             e.g. user@server.example.org
  DEPLOY_TARGET          Web document root on the server

Optional:
  DEPLOY_RSYNC_OPTS      rsync flags (default: -avz)
EOF
}

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "Error: '$1' is required but not installed." >&2
    exit 1
  fi
}

validate_remote_config() {
  if [[ -z "$DEPLOY_SSH" ]]; then
    echo "Error: DEPLOY_SSH is not set. Copy deploy.env.example to deploy.env." >&2
    exit 1
  fi
  if [[ -z "$DEPLOY_TARGET" ]]; then
    echo "Error: DEPLOY_TARGET is not set. Copy deploy.env.example to deploy.env." >&2
    exit 1
  fi
}

build_staging() {
  require_cmd npm
  require_cmd node

  echo "→ Installing npm dependencies…"
  if [[ -f package-lock.json ]]; then
    npm ci
  else
    npm install
  fi

  echo "→ Building site (vite + assemble)…"
  npm run build

  echo "→ Staging release…"
  rm -rf "$STAGING"
  mkdir -p "$STAGING"
  cp -R dist/. "$STAGING/"
  find "$STAGING" -name '.DS_Store' -delete 2>/dev/null || true
}

publish_local() {
  local dest="$1"
  echo "→ Publishing to $dest"
  mkdir -p "$dest"
  if command -v rsync >/dev/null 2>&1; then
    rsync -a --delete "$STAGING/" "$dest/"
  else
    rm -rf "${dest:?}/"*
    cp -R "$STAGING/." "$dest/"
  fi
}

deploy_local_only() {
  : "${DEPLOY_TARGET:=$ROOT/public}"
  build_staging
  publish_local "$DEPLOY_TARGET"
  rm -rf "$STAGING"
  echo "✓ Local build complete → $DEPLOY_TARGET"
  echo "  Preview with: cd public && python3 -m http.server 8080"
}

deploy_remote() {
  validate_remote_config
  require_cmd ssh
  require_cmd rsync

  build_staging

  echo "→ Uploading to $DEPLOY_SSH:$DEPLOY_TARGET"
  ssh "$DEPLOY_SSH" "mkdir -p $(printf '%q' "$DEPLOY_TARGET")"
  # shellcheck disable=SC2086
  rsync $DEPLOY_RSYNC_OPTS --delete "$STAGING/" "$DEPLOY_SSH:$DEPLOY_TARGET/"

  rm -rf "$STAGING"
  echo "✓ Deploy complete → $DEPLOY_SSH:$DEPLOY_TARGET"
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --local-only) MODE="local-only" ;;
    --help|-h)    usage; exit 0 ;;
    *)            echo "Unknown option: $1" >&2; usage; exit 1 ;;
  esac
  shift
done

case "$MODE" in
  local-only) deploy_local_only ;;
  remote)     deploy_remote ;;
esac
