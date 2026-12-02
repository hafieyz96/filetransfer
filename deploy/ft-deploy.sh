#!/bin/bash
# Dipanggil oleh GitHub Actions melalui SSH selepas setiap push ke main.
# Tarik versi terbaru, semak, restart kalau perlu, dan patah balik kalau gagal.
# Pasang di server sebagai /usr/local/bin/ft-deploy (lihat README, bahagian Auto-deploy).
set -u
APP=${APP:-/opt/status-bot}
LOG=${LOG:-/var/log/ft-deploy.log}
LOCK=${LOCK:-/var/lock/ft-deploy.lock}
HEALTH=${HEALTH:-http://localhost:3000/health}
PATH="$PATH:/usr/local/bin:/usr/bin:/bin"

say() { echo "[$(date -u +%FT%TZ)] $*" | tee -a "$LOG"; }

cd "$APP" || { echo "tiada $APP"; exit 1; }
exec 9>"$LOCK"
flock -w 120 9 || { say "deploy lain masih jalan"; exit 1; }

git fetch -q origin main || { say "git fetch gagal"; exit 1; }
OLD=$(git rev-parse HEAD)
NEW=$(git rev-parse origin/main)
if [ "$OLD" = "$NEW" ]; then say "sudah terkini (${NEW:0:7})"; exit 0; fi

# fail di server yang diedit terus tak akan ditimpa senyap
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  say "ada ubahan tempatan pada fail tracked, berhenti:"
  git status --short --untracked-files=no
  exit 1
fi

CHANGED=$(git diff --name-only "$OLD" "$NEW")
say "deploy ${OLD:0:7} -> ${NEW:0:7}"
git reset -q --hard "$NEW" || { say "git reset gagal"; exit 1; }

NEEDS_NPM=0; NEEDS_RESTART=0; NPM_RAN=0; RESTARTED=0
echo "$CHANGED" | grep -qE '^package(-lock)?\.json$' && NEEDS_NPM=1
# page HTML dibaca dari disk setiap request, jadi tak perlu restart
echo "$CHANGED" | grep -qE '^(index\.js|lib/|package(-lock)?\.json$|ecosystem\.config\.js$)' && NEEDS_RESTART=1

rollback() {
  say "GAGAL: $1. Patah balik ke ${OLD:0:7}"
  git reset -q --hard "$OLD"
  [ "$NPM_RAN" = 1 ] && npm ci --omit=dev --no-audit --no-fund >>"$LOG" 2>&1
  [ "$RESTARTED" = 1 ] && pm2 restart status-bot >>"$LOG" 2>&1
  exit 1
}

for f in index.js lib/*.js; do
  node --check "$f" 2>>"$LOG" || rollback "ralat sintaks dalam $f"
done

if [ "$NEEDS_NPM" = 1 ]; then
  NPM_RAN=1
  npm ci --omit=dev --no-audit --no-fund >>"$LOG" 2>&1 || rollback "npm ci gagal"
fi

if [ "$NEEDS_RESTART" = 1 ]; then
  RESTARTED=1
  pm2 restart status-bot >>"$LOG" 2>&1 || rollback "pm2 restart gagal"
  ok=0
  for _ in $(seq 1 "${TRIES:-20}"); do
    sleep "${WAIT:-2}"
    if curl -fsS -m 3 -o /dev/null "$HEALTH" 2>/dev/null; then ok=1; break; fi
  done
  [ "$ok" = 1 ] || rollback "app tak sihat selepas restart"
  say "restart OK"
else
  say "tiada restart diperlukan (fail statik sahaja)"
fi
say "siap: ${NEW:0:7}"
