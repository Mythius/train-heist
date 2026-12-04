#!/usr/bin/env bash
# =============================================================================
# One-time setup for https://arkranium.msouthwick.com  (run ON the server):
#
#   sudo bash ~/Github/train-heist/deploy/setup-arkranium.sh
#
# It:  1. runs the game server as a service (user matthias, port 18090,
#         restarts on crash / reboot)
#      2. adds the nginx site (with websockets for multiplayer)
#      3. gets the https certificate with certbot
#
# Later updates need no sudo for page changes:  cd ~/Github/train-heist && git pull
# (Server code changes also need:  sudo systemctl restart arkranium)
# =============================================================================
set -euo pipefail

DOMAIN=arkranium.msouthwick.com
PORT=18090
APP_USER=matthias
APP_DIR=/home/$APP_USER/Github/train-heist
BUN=/home/$APP_USER/.bun/bin/bun

if [ "$(id -u)" -ne 0 ]; then echo "Run with sudo."; exit 1; fi
[ -d "$APP_DIR" ] || { echo "Missing $APP_DIR (git clone the repo there first)."; exit 1; }

# 1. Service -------------------------------------------------------------------
cat > /etc/systemd/system/arkranium.service <<EOF
[Unit]
Description=Arkranium (train-heist game server)
After=network.target

[Service]
User=$APP_USER
WorkingDirectory=$APP_DIR
Environment=PORT=$PORT
ExecStart=$BUN run index.ts
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now arkranium
systemctl restart arkranium

# 2. nginx site ----------------------------------------------------------------
cat > /etc/nginx/sites-available/$DOMAIN <<EOF
server {
    listen 80;
    server_name $DOMAIN;

    # The front page is the hub that links every test page.
    location = / { return 302 /hub.html; }

    location / {
        proxy_pass http://localhost:$PORT;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        add_header Cache-Control "no-cache";
    }
}
EOF
ln -sf /etc/nginx/sites-available/$DOMAIN /etc/nginx/sites-enabled/$DOMAIN
nginx -t
systemctl reload nginx

# 3. https ---------------------------------------------------------------------
certbot --nginx -d $DOMAIN --non-interactive --redirect

echo
echo "Done: https://$DOMAIN"
systemctl --no-pager status arkranium | head -5
