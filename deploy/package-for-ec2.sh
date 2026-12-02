#!/usr/bin/env bash
# Creates a clean tarball for EC2 (no node_modules, no .env secrets).
# Output: ../elavon-api-ec2.tar.gz (next to the project folder)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT_DIR="$ROOT/dist-deploy"
STAMP="$(date +%Y%m%d)"
mkdir -p "$OUT_DIR"
ARCHIVE="$OUT_DIR/elavon-api-ec2-${STAMP}.tar.gz"

cd "$ROOT"

tar -czf "$ARCHIVE" \
  --exclude='./dist-deploy' \
  --exclude='node_modules' \
  --exclude='*/node_modules' \
  --exclude='.git' \
  --exclude='.env' \
  --exclude='server/data/transactions/*' \
  --exclude='client/dist' \
  --exclude='.DS_Store' \
  --exclude='*.pem' \
  --exclude='server/secrets/*' \
  --exclude='assets' \
  .

echo "Created: $ARCHIVE"
echo ""
echo "Upload to EC2:"
echo "  scp -i your-key.pem $ARCHIVE ubuntu@<ELASTIC-IP>:~/"
echo ""
echo "On EC2:"
echo "  mkdir -p ~/elavon-api && tar -xzf ~/elavon-api-ec2-*.tar.gz -C ~/elavon-api"
echo "  cd ~/elavon-api && cp .env.example .env && nano .env"
echo "  # set CLIENT_ORIGIN=https://YOUR_DOMAIN  NODE_ENV=production"
echo "  sudo bash deploy/setup-server.sh YOUR_DOMAIN"
