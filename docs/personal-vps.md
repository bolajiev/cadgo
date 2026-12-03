# Cadgo on a private VPS

**The short recommendation:** keep Cadgo as a single-user, password-protected Next.js app on this VPS. Put documents and STEP builds in local folders with atomic writes, keep IndexedDB as the offline cache, run it under systemd, and back the data up nightly. Do not add OAuth, a second database service, or a model fallback for a one-person shop. Add a named Cloudflare Tunnel only when you want a hostname that survives restarts.

## What is implemented

| Concern | Implementation |
|---|---|
| Login | One password, scrypt hash in `.env.local`, signed HMAC session cookie (`HttpOnly`, `SameSite=Lax`, `Secure` on HTTPS), 30-day expiry, 8 attempts per 10 minutes per IP |
| Gate | `proxy.ts` protects pages and APIs; sensitive route handlers re-check the session so a proxy bypass is not enough |
| Database | `.data/projects/<document-id>.json` plus `.data/projects/index.json`; mode `0700`/`0600`, atomic temp-file rename |
| Real CAD | OpenCascade/build123d builds in `.data/brep/<id>/`; STEP/GLB/STL + project + build history |
| Autosave | Every document mutation is debounced to the VPS; IndexedDB remains a local cache and a migration source |
| Library | Header **Projects** dialog: open, create, delete, save state; current project is marked |
| Access | Existing Cloudflare Tunnel to port 3050; HTTPS and SSE verified through the tunnel |
| Service | `cadgo.service` (systemd) starts on boot and restarts on crash |
| Backup | `npm run backup` writes a dated `.tar.gz`; a daily systemd timer keeps 14 days |

## Files and commands

```sh
# Login credentials (gitignored, mode 600)
cat /root/cadgo/.cadgo-credentials

# Change the password, then restart (also rotates the session secret)
cd /root/cadgo
npm run auth:password -- "a new long password"
systemctl restart cadgo

# Service and logs
systemctl status cadgo
journalctl -u cadgo -f

# Project data and backups
ls -la /root/cadgo/.data/projects
ls -la /root/cadgo/.data/brep
npm run backup
ls -la /root/cadgo/.data/backups

# Current quick-tunnel URL (changes when cloudflared restarts)
grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' /tmp/cad-tunnel-3050.log | head -1

# If the tunnel stops, start it again and read the new URL
nohup cloudflared tunnel --url http://127.0.0.1:3050 --no-autoupdate > /tmp/cad-tunnel-3050.log 2>&1 &
sleep 4
grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' /tmp/cad-tunnel-3050.log | head -1
```

`CADGO_STORE=off` disables the server library; `CADGO_STORE=local` forces it on. Without either value it follows the login gate, so a server without a password does not expose a project folder. `CADGO_AUTH=off` disables the login gate; do not set it on the VPS.

## Real CAD B-Rep service

The `/brep` workbench is a second, private CAD path. It uses build123d 0.10 + OpenCascade through the local `agentcad` CLI:

```sh
/root/cad/.venv/bin/agentcad --help
```

Each project is isolated under `.data/brep/<id>/`; builds run with `--no-daemon` so a shared daemon cannot route a build into another project. The source is checked against an allowlist before execution, the build has `CADGO_BREP_TIMEOUT_MS` (default 120s), and every build produces STEP, GLB, STL and a validation report. `CADGO_BREP=off` disables the workbench. It is disabled automatically on Vercel.

This is the one deliberate exception to the “browser-only geometry” rule: OpenCascade needs a real process and the VPS is private. Do not expose `/api/brep` on a public host or a shared multi-user deployment. The Assembly Studio still compiles OpenSCAD in the browser.

## systemd units used on this host

```ini
# /etc/systemd/system/cadgo.service
[Unit]
Description=Cadgo private CAD studio (VPS)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=/root/cadgo
Environment=NODE_ENV=production
Environment=PORT=3050
ExecStart=/root/.nvm/versions/node/v24.21.0/bin/node /root/cadgo/node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3050
Restart=always
RestartSec=3
KillMode=mixed
TimeoutStopSec=20
LimitNOFILE=65535
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
```

```ini
# /etc/systemd/system/cadgo-agent-queue.service
[Unit]
Description=Cadgo shared agent queue worker
After=network-online.target

[Service]
Type=simple
WorkingDirectory=/root/cadgo
EnvironmentFile=/root/cadgo/.env.local
Environment=NODE_ENV=production
Environment=CADGO_AGENT_QUEUE_CONCURRENCY=2
Environment=CADGO_AGENT_QUEUE_IDLE_MS=0
Environment=CADGO_AGENT_QUEUE_POLL_MS=250
ExecStart=/root/.nvm/versions/node/v24.21.0/bin/node /root/cadgo/.worker/brep-agent-queue-worker.mjs
Restart=always
RestartSec=3
KillMode=mixed
TimeoutStopSec=20
LimitNOFILE=65535
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
```

### PostgreSQL agent queue

Create a database and role once on the database host:

```bash
sudo -u postgres psql -c "CREATE ROLE cadgo_queue LOGIN PASSWORD '<password>';"
sudo -u postgres createdb -O cadgo_queue cadgo_queue
```

Put the URL in `.env.local` on every host and in the queue service's environment:

```bash
CADGO_QUEUE_DATABASE_URL=postgres://cadgo_queue:<password>@127.0.0.1:5432/cadgo_queue
# CADGO_QUEUE_SCHEMA=public
# CADGO_QUEUE_DATABASE_SSL=1
```

The queue tables are created automatically on first use. The DB stores project documents, artifact bundles, jobs, host heartbeats, leases and agent run state; each web/worker host uses `CADGO_BREP_DIR` only as a node-local cache.

Run `npm run build` before enabling the queue unit; it bundles both the queue daemon and the per-run executor. Set `CADGO_QUEUE_DATABASE_URL` in `.env.local` to a PostgreSQL database reachable by every host, and set a distinct `CADGO_AGENT_QUEUE_HOST` per host. The queue directory is no longer required.

Run `npm run migrate:brep` once on the host that currently owns the project library. After that, every web/worker host can use an empty node-local `CADGO_BREP_DIR`; project documents and artifact bundles live in PostgreSQL. An additional worker-only host sets `CADGO_AGENT_REMOTE=1` and `CADGO_AGENT_REMOTE_DIR=/var/lib/cadgo-agent-remote`; it downloads the project bundle, runs the agent locally and uploads the final bundle.

```ini
# /etc/systemd/system/cadgo-agent-queue-remote.service
[Unit]
Description=Cadgo remote PostgreSQL queue worker
After=network-online.target

[Service]
Type=simple
WorkingDirectory=/root/cadgo
EnvironmentFile=/root/cadgo/.env.local
Environment=NODE_ENV=production
Environment=CADGO_AGENT_REMOTE=1
Environment=CADGO_AGENT_REMOTE_DIR=/var/lib/cadgo-agent-remote
Environment=CADGO_AGENT_QUEUE_CONCURRENCY=2
Environment=CADGO_AGENT_QUEUE_IDLE_MS=0
Environment=CADGO_AGENT_QUEUE_POLL_MS=250
ExecStart=/root/.nvm/versions/node/v24.21.0/bin/node /root/cadgo/.worker/brep-agent-queue-worker.mjs
Restart=always
RestartSec=3
KillMode=mixed
TimeoutStopSec=20
LimitNOFILE=65535
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
```

```ini
# /etc/systemd/system/cadgo-backup.service
[Unit]
Description=Back up Cadgo VPS projects
After=cadgo.service

[Service]
Type=oneshot
WorkingDirectory=/root/cadgo
Environment=CADGO_BACKUP_DAYS=14
ExecStart=/root/.nvm/versions/node/v24.21.0/bin/node /root/cadgo/node_modules/tsx/dist/cli.mjs /root/cadgo/scripts/backup-projects.ts
Nice=10
```

```ini
# /etc/systemd/system/cadgo-backup.timer
[Unit]
Description=Daily Cadgo project backup

[Timer]
OnCalendar=*-*-* 03:15:00
Persistent=true
RandomizedDelaySec=300

[Install]
WantedBy=timers.target
```

The Node path is the nvm-installed version on this host; update it if you change Node versions. After editing a unit: `systemctl daemon-reload`, then `systemctl restart cadgo` or `systemctl restart cadgo-backup.timer`.

Cadgo binds to `127.0.0.1:3050`. The Cloudflare Tunnel is the public path, so the password is never sent over plain HTTP. For a direct local check, use `curl http://127.0.0.1:3050/...` or an SSH port-forward; do not expose port 3050 on the public interface. Old Cadgo dev/test servers on 3001, 3037 and 3040–3042 were stopped so this is the only reachable instance.

## Why these choices

### Signed cookie, not an auth provider

There is exactly one user and no third-party identity to federate. A scrypt password hash plus a signed, `HttpOnly` cookie is smaller than Auth.js and has no callback URLs, provider secrets, or account tables. The cookie is an HMAC-signed owner claim with an expiry; rotating `CADGO_AUTH_SECRET` invalidates every session. OWASP recommends `Secure`, `HttpOnly`, `SameSite`, server-side expiry, and a logout that actually clears the session; all are in place. Login failures are rate-limited per IP, and the password hash uses scrypt with a per-password salt.

If you later add a second person, move to per-user accounts and a server-side session table before sharing the hostname.

### JSON documents, not SQLite (yet)

Each project is already one JSON document. Storing one file per document keeps backup, inspection, and `scp` trivial, and atomic rename prevents half-written files. The in-process write queue serialises overlapping tabs. SQLite becomes worthwhile when you need multi-user queries, search, or many small records; at that point one `node:sqlite` file plus a WAL is the natural upgrade. A separate database container is not worth the operations cost for one user.

### A stable tunnel is the next upgrade, not a dependency now

Cloudflare documents Quick Tunnels as testing-only: no uptime guarantee and a new hostname each time `cloudflared` starts. The current quick tunnel works, including SSE, but it is not a permanent address. A named Cloudflare Tunnel (account + domain) or `tailscale serve` gives a stable HTTPS hostname. Until then, bookmark the current URL and keep the `cloudflared` process alive.

### Backups are part of the database

The VPS is a single point of failure. `npm run backup` creates a dated archive of `.data/projects` and `.data/brep` and prunes after 14 days; the timer runs daily at 03:15 with `Persistent=true`, so a missed run catches up. Copy the archive off the VPS regularly (`rsync`, `rclone`, or another machine). The repository itself is not a backup of `.data`.

## Limits to keep in mind

- Single user, last write wins. Two tabs editing the same project at the same time can overwrite each other; the VPS store is not a collaborative merge engine.
- OpenSCAD is a mesh/CSG kernel. There is no B-Rep, STEP, tolerances, or mating solver; STL/SCAD/GLB are the real outputs.
- The tunnel is only the transport. The password and the session cookie are the security boundary; a leaked URL still needs the password.
- Logout clears the cookie; there is no server-side session list. Rotate `CADGO_AUTH_SECRET` to invalidate every session immediately.
- `npm audit` still flags transitive packages under the optional Vercel Blob storage dependency. The VPS instance does not use Blob storage.
- The backup is local to this VPS until you copy it elsewhere.

## Next, in priority order

1. **Stable hostname**: named Cloudflare Tunnel or Tailscale. This removes the only "the link changed" failure mode.
2. **Robotics starter pack**: NEMA 17 mount, SG90/MG996 servo brackets, bearing/hub adapter, GT2 pulley. Each must be fully parametric and pass the existing audit.
3. **Library ergonomics**: thumbnails, duplicate, tags, and search. Useful once there are more than a handful of projects.
4. **Offsite backup**: push the nightly archive to storage you already own.

## Sources

- Next.js 16 `proxy.ts` convention, Node runtime, and the warning to authorize inside route handlers rather than rely on proxy alone: <https://nextjs.org/docs/app/api-reference/file-conventions/proxy>
- Cloudflare Quick Tunnel limitations (no uptime guarantee, hostname changes, testing-only): <https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/>
- OWASP session management (Secure/HttpOnly/SameSite, expiry, logout): <https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html>
- OWASP password storage (scrypt, salts): <https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html>
- Node.js `crypto.scrypt`: <https://nodejs.org/api/crypto.html#cryptoscryptpassword-salt-keylen-options-callback>
