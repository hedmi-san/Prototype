#!/usr/bin/env bash
set -euo pipefail

# One-command update & redeploy script for Nodaroo Docker VPS

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

echo "==> Pulling latest changes from GitHub..."
cd "$APP_DIR"
git checkout -- backend/dist 2>/dev/null || true
git pull --ff-only

echo "==> Ensuring local PostgreSQL is running..."
if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
  systemctl start postgresql || true
else
  service postgresql start || true
fi

echo "==> Building backend..."
cd "$APP_DIR/backend"
npm ci --include=dev
npm run build

echo "==> Building frontend..."
cd "$APP_DIR/frontend"
npm ci --include=dev
npm run build

echo "==> Restarting distributor-app via PM2..."
cd "$APP_DIR/backend"
if pm2 describe distributor-app >/dev/null 2>&1; then
  pm2 restart distributor-app --update-env
else
  pm2 start dist/server.js --name distributor-app
fi
pm2 save

echo "==> Deploy complete! Status:"
pm2 status distributor-app
