#!/usr/bin/env bash
# Runs ON the VPS (deploy.ps1 uploads and starts it). Installs / updates the invitation as a
# Docker project behind the existing Traefik, like the other apps in /docker/.
#
#   bash install-docker.sh <domain> <release-folder>
#
# Guests' wishes and game totals live in /docker/jithin-dona-wedding/data and are never
# touched by an update.
set -euo pipefail
DOMAIN="$1"
SRC="$2"
APP=/docker/jithin-dona-wedding
PORT=3417

# ---------------------------------------------------------------- find Traefik
TRAEFIK="$(docker ps --format '{{.Names}} {{.Image}}' | awk 'tolower($2) ~ /traefik/ {print $1; exit}')"
if [[ -z "$TRAEFIK" ]]; then echo "!! No running Traefik container found." >&2; exit 1; fi
ARGS="$(docker inspect "$TRAEFIK" --format '{{json .Config.Cmd}} {{json .Args}}')"
RESOLVER="$(grep -oE 'certificatesresolvers\.[A-Za-z0-9_-]+' <<<"$ARGS" | head -1 | cut -d. -f2 || true)"
RESOLVER="${RESOLVER:-letsencrypt}"
ENTRY="$(grep -oE 'entrypoints\.[A-Za-z0-9_-]+\.address=:443' <<<"$ARGS" | head -1 | cut -d. -f2 || true)"
ENTRY="${ENTRY:-websecure}"
# the network Traefik talks to apps on: its configured docker network if set, else its first network
NET="$(grep -oE 'providers.docker.network=[A-Za-z0-9_.-]+' <<<"$ARGS" | head -1 | cut -d= -f2 || true)"
if [[ -z "$NET" ]]; then
  NET="$(docker inspect "$TRAEFIK" --format '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' | awk '{print $1}')"
fi
echo "    traefik: $TRAEFIK  network: ${NET:-?}  entrypoint: $ENTRY  certresolver: $RESOLVER"

# ------------------------------------- tidy up the first (Nginx-based) attempt, if present
if systemctl list-unit-files jd-wedding.service --no-legend 2>/dev/null | grep -q jd-wedding; then
  systemctl disable --now jd-wedding >/dev/null 2>&1 || true
  rm -f /etc/systemd/system/jd-wedding.service
  systemctl daemon-reload
  echo "    removed the unused jd-wedding system service"
fi
if [[ -e /etc/nginx/sites-enabled/jd-wedding || -e /etc/nginx/sites-available/jd-wedding ]]; then
  rm -f /etc/nginx/sites-enabled/jd-wedding /etc/nginx/sites-available/jd-wedding
  echo "    removed the unused Nginx site file (Traefik serves the web ports)"
fi

# --------------------------------------------------------------- files
mkdir -p "$APP/site" "$APP/server" "$APP/data"
# replace the site's contents in place (the folder itself stays mounted in the container)
find "$APP/site" -mindepth 1 -delete
cp -r "$SRC/dist/." "$APP/site/"
cp "$SRC/server/server.mjs" "$APP/server/server.mjs"

NETWORK_BLOCK=""
SERVICE_NETWORKS=""
if [[ -n "$NET" && "$NET" != "host" ]]; then
  SERVICE_NETWORKS="    networks: [traefik]"
  NETWORK_BLOCK="networks:
  traefik:
    external: true
    name: $NET"
fi

cat > "$APP/docker-compose.yml" <<EOF
# Jithin & Dona wedding invitation (site + shared wishes / team game API)
# Managed by deploy/deploy.ps1 in the project; guests' data is in ./data
services:
  invitation:
    image: node:22-alpine
    restart: unless-stopped
    working_dir: /app
    command: ["node", "server/server.mjs"]
    environment:
      PORT: "$PORT"
      HOST: 0.0.0.0
      DATA_DIR: /data
      STATIC_DIR: /app/site
    volumes:
      - ./site:/app/site:ro
      - ./server:/app/server:ro
      - ./data:/data
    labels:
      traefik.enable: "true"
      traefik.http.routers.jdwedding.rule: Host(\`$DOMAIN\`)
      traefik.http.routers.jdwedding.entrypoints: $ENTRY
      traefik.http.routers.jdwedding.tls.certresolver: $RESOLVER
      traefik.http.services.jdwedding.loadbalancer.server.port: "$PORT"
$SERVICE_NETWORKS
$NETWORK_BLOCK
EOF

# --------------------------------------------------------------- start
cd "$APP"
docker compose -p jithin-dona-wedding up -d --remove-orphans
docker compose -p jithin-dona-wedding restart invitation >/dev/null   # pick up new server code
for i in $(seq 1 15); do
  if docker compose -p jithin-dona-wedding exec -T invitation wget -qO- "http://127.0.0.1:$PORT/api/health" 2>/dev/null; then echo; break; fi
  sleep 1
done
echo "Deployed. Site files: $APP/site   Data: $APP/data"
