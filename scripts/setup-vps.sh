#!/usr/bin/env bash
set -euo pipefail

# One-time setup script for Ubuntu 24.04 (Nodaroo Docker VPS)
# Installs Node.js 20, local PostgreSQL, PM2, and cloudflared, then builds & starts the app.

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_PORT="${PORT:-8080}"
DB_NAME="distributor_db"
DB_USER="distributor"

echo "==> [1/6] Updating system packages and installing essentials..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl ca-certificates gnupg git openssl postgresql postgresql-contrib

echo "==> [2/6] Installing Node.js 20 LTS and PM2..."
if ! command -v node >/dev/null 2>&1 || [ "$(node -v | cut -d. -f1 | tr -d v)" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi
if ! command -v pm2 >/dev/null 2>&1; then
  npm install -g pm2
fi

echo "==> [3/6] Starting local PostgreSQL and configuring database..."
if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
  systemctl enable --now postgresql
else
  service postgresql start
fi

ENV_FILE="$APP_DIR/backend/.env"
if [ -f "$ENV_FILE" ]; then
  echo "    Existing $ENV_FILE found — keeping existing credentials."
else
  DB_PASS="$(openssl rand -hex 16)"
  JWT_SECRET="$(openssl rand -hex 32)"

  su - postgres -c "psql -tAc \"SELECT 1 FROM pg_roles WHERE rolname='${DB_USER}'\"" | grep -q 1 || \
    su - postgres -c "psql -c \"CREATE USER ${DB_USER} WITH PASSWORD '${DB_PASS}';\""
  su - postgres -c "psql -c \"ALTER USER ${DB_USER} WITH PASSWORD '${DB_PASS}';\""

  su - postgres -c "psql -tAc \"SELECT 1 FROM pg_database WHERE datname='${DB_NAME}'\"" | grep -q 1 || \
    su - postgres -c "psql -c \"CREATE DATABASE ${DB_NAME} OWNER ${DB_USER};\""
  su - postgres -c "psql -c \"GRANT ALL PRIVILEGES ON DATABASE ${DB_NAME} TO ${DB_USER};\""

  cat > "$ENV_FILE" <<EOF
NODE_ENV=production
PORT=${APP_PORT}
SERVE_FRONTEND=true

PGHOST=127.0.0.1
PGPORT=5432
PGUSER=${DB_USER}
PGPASSWORD=${DB_PASS}
PGDATABASE=${DB_NAME}
PGSSL=false

JWT_SECRET=${JWT_SECRET}
JWT_EXPIRES_IN=24h
CORS_ALLOWED_ORIGINS=*
EOF
  chmod 600 "$ENV_FILE"
  echo "    Created $ENV_FILE with secure generated credentials."
fi

echo "==> [4/6] Installing cloudflared (for public IPv4 + IPv6 HTTPS access)..."
if ! command -v cloudflared >/dev/null 2>&1; then
  ARCH="$(dpkg --print-architecture)"
  curl -fsSL "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${ARCH}.deb" -o /tmp/cloudflared.deb
  dpkg -i /tmp/cloudflared.deb || apt-get install -f -y
  rm -f /tmp/cloudflared.deb
fi

echo "==> [5/6] Installing dependencies and building frontend + backend..."
cd "$APP_DIR/backend"
npm ci --include=dev
npm run build

cd "$APP_DIR/frontend"
npm ci --include=dev
npm run build

echo "==> [6/6] Starting app with PM2..."
cd "$APP_DIR/backend"
if pm2 describe distributor-app >/dev/null 2>&1; then
  pm2 restart distributor-app --update-env
else
  pm2 start dist/server.js --name distributor-app
fi
pm2 save

echo ""
echo "======================================================="
echo " Setup complete! App is running on port ${APP_PORT}"
echo " Check health: curl http://127.0.0.1:${APP_PORT}/api/health"
echo " Check logs:   pm2 logs distributor-app"
echo "======================================================="
