# RemoteControl

A self-hosted dashboard for one Linux machine: live CPU / memory / GPU metrics plus start-stop control of the long-running local services you declare in `config/services.yaml` (LLM servers, inference APIs, agents, dev daemons). The Settings page can also update the checkout the server runs from — check out the newest `release_*` branch, pull it, rebuild and restart.

- **Backend** (`src/`) — Node 22 + Fastify. Serves the JSON API, an SSE event stream and the built dashboard from one origin.
- **Frontend** (`web/`) — React + Vite single-page app behind a sign-in gate: dashboard, monitor, settings and accounts routes. What a visitor may see and do comes from the session the server issued. Installable as a PWA.
- **Services** are not plain child processes. Each one becomes a transient **systemd user scope** (`rc-<id>.scope`), so it keeps running when the dashboard restarts and is stopped with the exact signal and grace period you configured.

Metrics come from `/proc`, `/sys/class/hwmon` and `/sys/class/drm`. The GPU vendor is detected from the DRM device tree; AMD cards fall back to `rocm-smi`, NVIDIA cards to `nvidia-smi`. Missing sensors degrade instead of failing; a machine with no GPU metrics shows no GPU panel at all.

## Requirements

| Requirement | Needed for | Check |
| --- | --- | --- |
| Linux | the `/proc`, `/sys/class/hwmon`, `/sys/class/drm` readers | `uname -s` |
| Node.js >= 22 | server and builds (`engines` in `package.json`) | `node -v` |
| systemd user session with `systemctl --user` and `systemd-run` | every service start and stop | `systemctl --user is-system-running` |
| `rocm-smi` or `nvidia-smi` (optional) | GPU metrics fallback for AMD / NVIDIA cards | `command -v rocm-smi`, `command -v nvidia-smi` |
| Tunnel or reverse proxy (optional) | access from outside `127.0.0.1` | see `server.public_url` |
| `git` + a reachable remote | the self-update on the Settings page | `git -C <root> remote -v` |
| logind power access for the server's user | the *Shutdown* / *Restart* buttons | `systemctl --dry-run poweroff` exits 0 |

## Quick start

```bash
cp .env.example .env
cp config/config.yaml.example config/config.yaml
cp config/services.yaml.example config/services.yaml
# put a real token in .env:  openssl rand -hex 32
npm install
npm run build
npm start          # http://127.0.0.1:8790 - API, dashboard and SSE on one origin
```

Open the dashboard: on a fresh database it asks you to create the first admin account, and every later visit signs in with that login.

The real config files are gitignored on purpose, so a fresh clone has to copy them from the `.example` templates first; until they exist the server exits with `config error: config file not found: ...`.

## Configuration files

| File | Create it from | Contents |
| --- | --- | --- |
| `.env` | `.env.example` | secrets referenced as `${NAME}` from the YAML files |
| `config/config.yaml` | `config/config.yaml.example` | listen address, break-glass API token and session lifetime, sampling intervals, sensor hints, self-update rules |
| `config/services.yaml` | `config/services.yaml.example` | the services that become cards and systemd scopes |
| nginx vhost (optional) | `config/nginx.conf.example` | puts the dashboard and proxied services behind one port |

## How services work

- Start: `systemd-run --user --scope` with your configured kill signal, grace period, cwd and env; stdout/stderr land in `logs/<id>.log`.
- Stop: `systemctl --user stop <unit>.scope`. Services started by hand can be stopped via `external_stop_command`.
- Status follows the health checks: `starting` until `health.url` answers, `ready` once it does, `degraded` when a ready service stops answering, `failed` with `lastExitCode` on a non-zero exit.
- A service may declare `fields:` - declarative start options (`select`, `secret`, `text`, `int`, `toggle`). The card shows them read-only; the service page edits them, and its api key is saved through `PUT /api/services/:id/secret` without a start. Each field either appends argv or fills an environment variable, so a new kind of option needs no schema change. A `secret` value goes into the scope's environment, never into argv or `--setenv`, which `ps` would expose.
- On startup, units that are already active are adopted as external instead of restarted.

Statuses: `stopped`, `starting`, `running`, `ready`, `degraded`, `stopping`, `failed`, `external`.

## Accounts and roles

Accounts live in the SQLite database under `storage.path` (`data/remotecontrol.db`): scrypt password hashes, sessions kept only as hashes. A fresh database has no accounts, so the dashboard shows a *create the first account* form; that first account is always an `admin`.

| Role | May do |
| --- | --- |
| `admin` | everything, including managing accounts, applying a self-update and powering the host off |
| `manager` | watch the machine, start and stop services, read logs |
| `guest` | read the service list only — no metrics, no logs, no controls |

Each route names the permission it needs, so the dashboard hides exactly what the server would refuse; the SSE stream filters per connection the same way. The last remaining admin can be neither demoted nor deleted, and you cannot delete your own account. `auth.token` (`RC_AUTH_TOKEN`) keeps working as a break-glass **admin** credential for `curl` and health probes.

## API

All `/api/*` routes except `/api/health` and the session-opening `/api/auth/*` routes require `Authorization: Bearer <session token>` or the break-glass token. `EventSource` cannot send headers, so only `/api/events` also accepts `?token=`. The full route table is in [SETUP.md](SETUP.md).

## Self-update

The Settings page updates the checkout the server itself runs from. A release is a branch named `release_<version>` whose `package.json` carries that version; *Check for updates* fetches `update.remote` and selects the newest release branch above the running version, *Update now* runs `git checkout`, `git pull --ff-only`, `npm install` (when manifests changed), `npm run build` and restarts. The work happens in its own process so it survives the server it restarts. [SETUP.md](SETUP.md#6-self-update) covers restart modes and limits; [RELEASE.md](RELEASE.md) is the publishing procedure.

## npm scripts

| Script | What it does |
| --- | --- |
| `npm run dev:server` | `tsx watch src/index.ts` — API only, on `server.port` |
| `npm run dev:web` | Vite dev server on `:5173`, `/api` proxied to the backend |
| `npm run build` | `tsc -p tsconfig.server.json` + `vite build` |
| `npm start` | `node dist/server/index.js` — API and dashboard on one port |
| `npm run typecheck` | `tsc --noEmit` over all configs |
| `npm test` | `node --import tsx --test test/*.test.ts` (node:test, no server needed) |
| `npm run users -- list` | account recovery from a terminal: `list`, `create <login> <password> [--role …]`, `passwd <login> <password>` |

## Layout

```
src/            Fastify server, config loader, systemd unit manager, /proc and /sys readers
src/auth/       request authentication and the role → permission table
src/users/      account repository, scrypt passwords, session store
src/db/         SQLite connection and migrations
src/cli/        account recovery from a terminal (npm run users)
src/update/     self-update: release-branch resolution, git steps, runner process, restart
src/host/       logind power capability, shutdown and reboot requests
web/            React SPA (sign-in gate, dashboard, monitor, settings, accounts) + PWA assets
config/         *.example templates; the real config files are local
test/           node:test suites (no server required)
SETUP.md        configuration reference, launch modes, systemd unit, nginx routing, API table, troubleshooting
```

## Setup guide

[SETUP.md](SETUP.md) covers every configuration key with its constraints, the development workflow, running the backend as a systemd user service, the nginx + tunnel routing scheme, the full API route table, verification commands, and troubleshooting.
