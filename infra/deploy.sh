#!/bin/bash
# NeroFlash Deploy Protocol
# Usage: ./infra/deploy.sh [--skip-commit]
#
# Steps:
#   1. Typecheck all packages
#   2. Build all packages
#   3. Commit & push to GitHub (unless --skip-commit)
#   4. Pull on VPS
#   5. Build on VPS
#   6. Restart PM2 services
#   7. Verify services are running

set -euo pipefail

VPS_HOST="ubuntu@3.218.152.64"
VPS_KEY="$HOME/.ssh/neroflash.pem"
VPS_DIR="/home/ubuntu"
SSH_CMD="ssh -i $VPS_KEY -o ConnectTimeout=10 $VPS_HOST"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

step() { echo -e "\n${GREEN}▶ $1${NC}"; }
warn() { echo -e "${YELLOW}⚠ $1${NC}"; }
fail() { echo -e "${RED}✗ $1${NC}"; exit 1; }

# --- Step 1: Typecheck ---
step "Typechecking all packages..."
for pkg in shared scanner agent; do
  if ! $pkg/node_modules/.bin/tsc --noEmit -p $pkg/tsconfig.json 2>/dev/null; then
    # Fallback: try root tsc
    tsc --noEmit -p $pkg/tsconfig.json || fail "$pkg typecheck failed"
  fi
done
echo -e "${GREEN}✓ All packages typecheck clean${NC}"

# --- Step 2: Build locally ---
step "Building all packages..."
npm run build || fail "Local build failed"
echo -e "${GREEN}✓ Local build complete${NC}"

# --- Step 3: Commit & push ---
if [[ "${1:-}" != "--skip-commit" ]]; then
  if [[ -n $(git status -s) ]]; then
    step "Uncommitted changes detected — please commit first or use --skip-commit"
    git status -s
    fail "Uncommitted changes. Commit first, then re-run."
  fi

  step "Pushing to GitHub..."
  git push origin main || fail "Push failed"
  echo -e "${GREEN}✓ Pushed to origin/main${NC}"
else
  warn "Skipping commit/push (--skip-commit)"
fi

# --- Step 4: Pull on VPS ---
step "Pulling latest on VPS..."
$SSH_CMD "cd $VPS_DIR && git pull origin main" || fail "VPS pull failed"
echo -e "${GREEN}✓ VPS pull complete${NC}"

# --- Step 5: Build on VPS ---
step "Building on VPS..."
$SSH_CMD "cd $VPS_DIR && npm run build" || fail "VPS build failed"
echo -e "${GREEN}✓ VPS build complete${NC}"

# --- Step 6: Restart services ---
step "Restarting PM2 services..."
$SSH_CMD "cd $VPS_DIR && pm2 restart all" || fail "PM2 restart failed"
echo -e "${GREEN}✓ Services restarted${NC}"

# --- Step 7: Verify ---
step "Verifying services (5s grace period)..."
sleep 5
$SSH_CMD "pm2 jlist" | python3 -c "
import json, sys
procs = json.load(sys.stdin)
all_ok = True
for p in procs:
    name = p['name']
    status = p['pm2_env']['status']
    restarts = p['pm2_env']['restart_time']
    icon = '✓' if status == 'online' else '✗'
    print(f'  {icon} {name}: {status} (restarts: {restarts})')
    if status != 'online':
        all_ok = False
if not all_ok:
    sys.exit(1)
" || fail "Some services are not online"

echo -e "\n${GREEN}═══════════════════════════════════════${NC}"
echo -e "${GREEN}  Deploy complete — all services live   ${NC}"
echo -e "${GREEN}═══════════════════════════════════════${NC}"
