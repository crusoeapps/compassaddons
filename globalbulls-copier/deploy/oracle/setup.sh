#!/usr/bin/env bash
# Run ON the Oracle VM (Ubuntu), from the globalbulls-copier folder:  bash deploy/oracle/setup.sh
# Installs: the copier as a systemd service + Caddy (free https) + DuckDNS (free fixed address).
set -euo pipefail
APP_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
USER_NAME="$(id -un)"

read -rp "DuckDNS subdomain (e.g. mybulls -> mybulls.duckdns.org): " SUB
read -rp "DuckDNS token (from duckdns.org): " DTOKEN
[ -f "$APP_DIR/.env" ] || cp "$APP_DIR/.env.example" "$APP_DIR/.env"
grep -q '^BIND=' "$APP_DIR/.env" || echo "BIND=127.0.0.1" >> "$APP_DIR/.env"
chmod 600 "$APP_DIR/.env"
echo ">> Edit $APP_DIR/.env now and add your Alpaca PAPER keys, then press Enter."; read -r _

sudo apt-get update -y
sudo apt-get install -y python3 curl debian-keyring debian-archive-keyring apt-transport-https gpg
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  sudo apt-get update -y && sudo apt-get install -y caddy
fi

# DuckDNS: point the name at this VM now, and refresh every 5 minutes
mkdir -p "$HOME/duckdns"
echo "curl -s \"https://www.duckdns.org/update?domains=$SUB&token=$DTOKEN&ip=\" -o \$HOME/duckdns/last.log" > "$HOME/duckdns/update.sh"
chmod 700 "$HOME/duckdns/update.sh"; bash "$HOME/duckdns/update.sh"
( crontab -l 2>/dev/null | grep -v duckdns/update.sh; echo "*/5 * * * * $HOME/duckdns/update.sh" ) | crontab -

# App service (restarts on crash and at boot)
sed "s|__USER__|$USER_NAME|g; s|__DIR__|$APP_DIR|g" "$APP_DIR/deploy/oracle/copier.service" | sudo tee /etc/systemd/system/copier.service >/dev/null
sudo systemctl daemon-reload && sudo systemctl enable --now copier

# https reverse proxy
echo "$SUB.duckdns.org {
    reverse_proxy 127.0.0.1:8080
}" | sudo tee /etc/caddy/Caddyfile >/dev/null
sudo systemctl restart caddy

# Oracle Ubuntu images block everything but SSH in iptables: open 80/443
sudo iptables -I INPUT 5 -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 5 -p tcp --dport 443 -j ACCEPT
sudo apt-get install -y iptables-persistent >/dev/null 2>&1 || true
sudo netfilter-persistent save 2>/dev/null || true

TOKEN="$(grep '^WEBHOOK_TOKEN=' "$APP_DIR/.env" | cut -d= -f2 || true)"
sleep 3; [ -n "$TOKEN" ] || TOKEN="$(grep '^WEBHOOK_TOKEN=' "$APP_DIR/.env" | cut -d= -f2)"
echo
echo "Done. (Also open ports 80 and 443 in the Oracle VCN security list - see ORACLE_SETUP.md step 4.)"
echo "Dashboard:    https://$SUB.duckdns.org/?token=$TOKEN"
echo "MacroDroid:   https://$SUB.duckdns.org/signal?token=$TOKEN"
echo "Logs:         journalctl -u copier -f"
