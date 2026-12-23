#!/usr/bin/env bash
# Read-only: prints how Traefik is set up on this VPS, so the invitation can be added
# behind it. Changes nothing.
echo "=== what listens on 443 ==="
PID="$(ss -ltnpH 'sport = :443' 2>/dev/null | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2)"
if [[ -n "$PID" ]]; then
  echo "pid $PID: $(tr '\0' ' ' < /proc/$PID/cmdline)"
  echo "cgroup: $(head -3 /proc/$PID/cgroup | tr '\n' ' ')"
fi
echo "--- traefik as a system service? ---"
systemctl cat traefik 2>/dev/null | grep -v '^#' | sed -n '1,30p'
for d in /etc/traefik /opt/traefik /root/traefik; do
  [[ -d "$d" ]] || continue
  echo "--- files in $d ---"
  find "$d" -maxdepth 2 -type f \( -name '*.yml' -o -name '*.yaml' -o -name '*.toml' \) | while read -r f; do
    echo "# $f"; sed -n '1,80p' "$f"
  done
done
echo
echo "=== containers ==="
docker ps --format '{{.Names}}\t{{.Image}}\t{{.Ports}}' 2>&1
for c in $(docker ps --format '{{.Names}} {{.Image}}' | awk 'tolower($0) ~ /traefik/ {print $1}'); do
  echo
  echo "=== traefik container: $c ==="
  echo "--- command ---"
  docker inspect "$c" --format '{{json .Config.Cmd}}'
  docker inspect "$c" --format '{{json .Args}}'
  echo "--- networks ---"
  docker inspect "$c" --format '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}'
  echo "--- labels ---"
  docker inspect "$c" --format '{{json .Config.Labels}}'
  echo "--- mounts ---"
  docker inspect "$c" --format '{{range .Mounts}}{{.Source}} -> {{.Destination}}{{println}}{{end}}'
  echo "--- static config files ---"
  for f in $(docker inspect "$c" --format '{{range .Mounts}}{{.Source}} {{end}}'); do
    if [[ -f "$f" && "$f" =~ \.(ya?ml|toml)$ ]]; then echo "# $f"; sed -n '1,80p' "$f"; fi
    if [[ -d "$f" ]]; then ls "$f" 2>/dev/null | head -20 | sed "s|^|$f/|"; fi
  done
done
echo
echo "=== other example routers (labels of one container behind traefik) ==="
for c in $(docker ps --format '{{.Names}}'); do
  l="$(docker inspect "$c" --format '{{json .Config.Labels}}')"
  if echo "$l" | grep -q 'traefik.http.routers' && ! echo "$c" | grep -qi traefik; then echo "$c: $l"; break; fi
done
echo
echo "=== panels ==="
ls -d /data/coolify /etc/dokploy /root/docker-compose.yml /root/*.yml 2>/dev/null
echo "=== done ==="
