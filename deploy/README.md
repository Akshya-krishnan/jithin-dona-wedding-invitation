# Hosting on the Hostinger VPS

Live address: **https://jithin-dona-wedding.upgrowa.com**

The VPS already runs **Traefik** (Docker), which owns ports 80/443 and handles HTTPS for every app. The invitation is one more Docker project next to the others:

```
/docker/jithin-dona-wedding/
  docker-compose.yml   node:22-alpine container + Traefik labels (written by the installer)
  site/                the built invitation (dist/)
  server/server.mjs    serves the site + the shared wishes / team game API
  data/                wishes.json, scores.json  ← guests' data, kept across updates
```

## DNS (done)
hPanel → Domains → upgrowa.com → DNS: **A** record `jithin-dona-wedding` → `200.234.40.193`.

## Deploy / update
From this folder on Windows (VS Code terminal):

```powershell
npm run deploy -- -Server root@200.234.40.193 -Domain jithin-dona-wedding.upgrowa.com
```

It builds, uploads and restarts the container. You'll be asked for the VPS root password twice. The first time, Traefik gets the HTTPS certificate within about a minute.

## Handy commands on the VPS
```bash
cd /docker/jithin-dona-wedding
docker compose -p jithin-dona-wedding ps          # is it running?
docker compose -p jithin-dona-wedding logs -n 50  # recent log
cp -r data ~/jd-backup-$(date +%F)                # back up wishes & scores
```

To reset the game before the wedding: `echo '{}' > /docker/jithin-dona-wedding/data/scores.json && docker compose -p jithin-dona-wedding restart`.

`deploy/inspect-vps.sh` prints how Traefik is set up (read-only), in case something needs checking:
`Get-Content deploy/inspect-vps.sh | ssh root@200.234.40.193 "tr -d '\r' | bash"`

## Locally
- `npm run serve`: builds and runs everything at http://localhost:3417, with real shared wishes and game.
- `npm run dev` + `npm run api` in a second terminal: live-reload development.
