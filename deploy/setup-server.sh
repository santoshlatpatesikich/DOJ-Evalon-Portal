#!/usr/bin/env bash
# Run on a fresh Ubuntu 22.04/24.04 EC2 instance (after Elastic IP is attached).
# Usage: sudo bash deploy/setup-server.sh your-domain.com
set -euo pipefail

DOMAIN="${1:-}"
if [[ -z "$DOMAIN" ]]; then
  echo "Usage: sudo bash deploy/setup-server.sh your-domain.com"
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive

echo "==> Installing Node.js 20, nginx, certbot..."
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt-get update -y
apt-get install -y nginx certbot python3-certbot-nginx git

echo "==> Configuring nginx (HTTP only until certbot runs)..."
mkdir -p /var/www/certbot
sed "s/YOUR_DOMAIN/${DOMAIN}/g" deploy/nginx.conf > /etc/nginx/sites-available/elavon-api
# Temp HTTP-only block for first certbot run (comment out SSL server until certs exist)
cat > /etc/nginx/sites-available/elavon-api-bootstrap <<NGINX
server {
    listen 80;
    listen [::]:80;
    server_name ${DOMAIN};

    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }

    client_max_body_size 30M;

    location / {
        proxy_pass http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
NGINX
ln -sf /etc/nginx/sites-available/elavon-api-bootstrap /etc/nginx/sites-enabled/elavon-api
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl enable nginx && systemctl reload nginx

echo "==> Building app..."
npm run install:all
npm run build

echo "==> Installing systemd service..."
sed "s|/home/ubuntu/elavon-api|$(pwd)|g" deploy/elavon-api.service > /etc/systemd/system/elavon-api.service
systemctl daemon-reload
systemctl enable elavon-api

if [[ ! -f .env ]]; then
  echo "WARNING: Create .env before starting (cp .env.example .env)"
else
  systemctl restart elavon-api || true
fi

echo ""
echo "==> Next steps:"
echo "1. Point DNS A record: ${DOMAIN} -> this server's Elastic IP"
echo "2. Edit .env: CLIENT_ORIGIN=https://${DOMAIN}, NODE_ENV=production"
echo "3. systemctl restart elavon-api"
echo "4. After DNS propagates: certbot --nginx -d ${DOMAIN}"
echo "5. Replace bootstrap nginx with full config:"
echo "   sed 's/YOUR_DOMAIN/${DOMAIN}/g' deploy/nginx.conf > /etc/nginx/sites-available/elavon-api"
echo "   ln -sf /etc/nginx/sites-available/elavon-api /etc/nginx/sites-enabled/elavon-api"
echo "   nginx -t && systemctl reload nginx"
echo "6. Elavon whitelist IP: curl -s https://${DOMAIN}/api/ip"
