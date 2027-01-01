# Setup

Everything needed to run RemoteControl on your own machine: every configuration key with its
constraints, both launch modes, the systemd unit, the reverse proxy, the API route table and
troubleshooting. What the app is and how it works is in [README.md](README.md).

## 1. Requirements

| Requirement | Needed for | Check |
| --- | --- | --- |
| Linux | the `/proc`, `/sys/class/hwmon`, `/sys/class/drm` readers | `uname -s` |
| Node.js >= 22 | server and builds (`engines` in `package.json`) | `node -v` |
| systemd user session with `systemctl --user` and `systemd-run` | every service start and stop | `systemctl --user is-system-running` |
| `rocm-smi` or `nvidia-smi` (optional) | GPU metrics fallback for AMD / NVIDIA cards | `command -v rocm-smi`, `command -v nvidia-smi` |
| Tunnel or reverse proxy (optional) | access from outside `127.0.0.1` | see `server.public_url` |
| logind power access for the server's user | the *Shutdown* / *Restart* buttons on Settings | `systemctl --dry-run poweroff` exits 0 |

Missing sensors degrade instead of failing: an unknown `hwmon_label` yields `cpu.temperatureC: null`, and a machine whose detected card has no metrics source (no VRAM sysfs nodes and no `rocm-smi` / `nvidia-smi`) reports `gpu.source: "none"` - with no GPU metrics the Monitor page shows no GPU panel at all.

## 2. Create the local config files

| File | Create it from | In git |
| --- | --- | --- |
| `.env` | `.env.example` | ignored |
| `config/config.yaml` | `config/config.yaml.example` | ignored |
| `config/services.yaml` | `config/services.yaml.example` | ignored |
| nginx vhost | `config/nginx.conf.example` | the template is tracked, your copy is not |

```bash
npm install
cp .env.example .env
cp config/config.yaml.example config/config.yaml
cp config/services.yaml.example config/services.yaml
openssl rand -hex 32   # copy the output into RC_AUTH_TOKEN in .env
```

The server refuses to start without both YAML files: `config error: config file not found: <root>/config/config.yaml`.

`.env` is read from the **root directory** (see [Root directory](#5-root-directory)) at startup and never overrides variables already present in the environment. Every `${NAME}` reference used in the YAML files must resolve, otherwise startup stops with `config error: ... environment variable NAME is not set`.

`auth.token` (`RC_AUTH_TOKEN`) is the break-glass credential: it authenticates as an admin for `curl`, scripts and health probes. People use accounts instead — the first visit to an empty database asks the dashboard to create the first admin. An empty `auth.token` does not switch auth off, it only removes the break-glass path. Accounts, password hashes and sessions live in `<root>/data/remotecontrol.db`, never in a config file — see [Accounts and sessions](#accounts-and-sessions).

## 3. config/config.yaml

Every key is optional; a missing block falls back to the default below. Invalid values fail at startup with the exact path, for example `metrics.sample_interval_ms: Number must be greater than or equal to 250`.

| Key | Default | Constraints and notes |
| --- | --- | --- |
| `server.host` | `127.0.0.1` | loopback keeps the dashboard off the LAN; use `0.0.0.0` only if you want LAN access |
| `server.port` | `8790` | 1-65535 |
| `server.public_url` | unset | shown in the dashboard footer and used as the base of every card's service link, see [Service links](#service-links) |
| `auth.token` | `""` | normally `${RC_AUTH_TOKEN}`; the break-glass admin token for scripts and probes |
| `auth.session_ttl_hours` | `168` | 1-8760; 168 = 7 days |
| `storage.path` | `data` | `<path>/remotecontrol.db` under the root directory |
| `metrics.sample_interval_ms` | `2000` | 250-60000 |
| `metrics.retention_minutes` | `15` | 1-240, size of the in-memory history; set it to at least `60` to fill the monitor's 1h window |
| `metrics.status_interval_ms` | `5000` | 1000-60000, how often unit state and health checks are re-read |
| `metrics.cpu.hwmon_label` | `k10temp` | matched against `/sys/class/hwmon/hwmon*/name`; use `coretemp` on Intel |
| `metrics.gpu.card_path` | `""` (auto-detect) | set explicitly to a device directory such as `/sys/bus/pci/devices/0000:00:01.0` |
| `metrics.gpu.expect_pci_device` | unset | guards auto-detection, e.g. `0x1234`; read yours with `cat /sys/class/drm/card*/device/device` |
| `metrics.gpu.rocm_smi_fallback` | `true` | fall back to `rocm-smi` when sysfs exposes no VRAM nodes |
| `metrics.gpu.rocm_smi_interval_ms` | `10000` | 1000-600000; `rocm-smi` is a subprocess, so keep it slow |
| `metrics.gpu.nvidia_smi_fallback` | `true` | fall back to `nvidia-smi` when the detected card is NVIDIA |
| `metrics.gpu.nvidia_smi_interval_ms` | `10000` | 1000-600000; `nvidia-smi` is a subprocess, so keep it slow |
| `services_file` | `config/services.yaml` | resolved against the root directory |
| `update.enabled` | `true` | turns the Self-update panel and its API routes on |
| `update.remote` | `origin` | the git remote that is fetched and compared |
| `update.release_pattern` | `^release_(\d+\.\d+(?:\.\d+)?)$` | which branches count as releases; group 1 must be `X.Y` or `X.Y.Z` |
| `update.allow_dirty` | `false` | `false` blocks an update while the working tree has uncommitted changes |
| `update.run_install` | `true` | run `npm install` when the incoming commits touch `package.json` or a lock file |
| `update.run_build` | `true` | run `npm run build` before restarting |
| `update.restart_unit` | `""` | systemd user unit to restart, e.g. `remotecontrol.service`; see [Self-update](#6-self-update) |
| `update.fetch_timeout_ms` | `30000` | 1000-300000, how long `git fetch` may take |
| `update.auto_check_minutes` | `0` | 0-1440; `0` checks only when the dashboard asks |

## 4. config/services.yaml

Each entry becomes one card in the dashboard and one systemd scope unit.

```yaml
services:
  - id: my-service                    # [a-z0-9-], max 32 chars, must be unique
    name: My Service
    description: What this service is (shown on the card)
    unit: rc-my-service               # optional, defaults to rc-<id>; becomes rc-my-service.scope
    start:
      command: /opt/my-service/start.sh
      args: ["--port", "8092"]
      cwd: /opt/my-service
      env: {}
    stop:
      signal: SIGINT                  # SIGINT | SIGTERM | SIGHUP, default SIGINT
      grace_seconds: 90               # 1-900, default 60 -> systemd TimeoutStopSec
    health:
      url: http://127.0.0.1:8092/health
      ready_timeout_seconds: 300      # 5-3600, default 120
    external_stop_command: pkill      # used when the service runs but this server did not start it
    external_stop_args: ["-f", "my-service/server.py"]
    fields:                           # optional; each field is one control on the card
      - key: model                    # what the browser sends back on start
        type: select                  # dropdown; the chosen option's argv is appended to start.args
        label: Model
        default: small                # must be one of the option values
        options:
          - value: small              # [a-z0-9._-], max 64 chars, must be unique
            label: Small · 1.1 GB     # what the dropdown shows
            args: ["--family", "coder", "--model", "IQ1_M", "--yes"]
          - value: large
            label: Large · 2.7 GB
            args: ["--family", "qwen", "--model", "IQ3_XXS", "--yes"]
      - key: api_key
        type: secret                  # masked input; the value goes into env, never argv
        label: API key
        env: MY_SERVICE_API_KEY
      - key: workers
        type: int                     # number input; `--workers <value>` is appended
        label: Workers
        default: "4"
        args: ["--workers"]
      - key: verbose
        type: toggle                  # checkbox; true_args is appended when it is on
        label: Verbose
        true_args: ["--verbose"]
```

| Key | Required | Notes |
| --- | --- | --- |
| `id` | yes | lowercase letters, digits, dashes; used in URLs and as the log file name |
| `name` | yes | display name |
| `description` | no | shown on the card |
| `unit` | no | defaults to `rc-<id>`; the `.scope` suffix is added automatically |
| `start.command` | yes | an absolute path is safest; `${ENV}` references are expanded |
| `start.args` | no | passed verbatim, no shell parsing |
| `start.cwd` | no | becomes `systemd-run --working-directory` |
| `start.env` | no | injected with `--setenv`, on top of `RC_LOG_PATH`; the values in `.env` are already in this server's environment and the scope inherits them, so a key a service reads from its own environment needs no entry here at all — keeping it out of `argv` keeps `ps` from showing it to every user |
| `stop.signal` | no | delivered to the whole control group (`KillMode=control-group`) |
| `stop.grace_seconds` | no | systemd escalates to SIGKILL after this |
| `health` | no | without it a running unit is reported as `running`; with it, as `ready` only when the URL answers |
| `external_stop_command` | no | spawned directly (as argv, never through a shell) when the unit is not active but the process was started by hand |
| `fields` | no | the start options of the service; see the field table below |

### Fields

A field is one control and exactly one way to change a start: it appends argv, fills an environment variable, or both. The dashboard card shows every field read-only - a `secret` only as dots with a copy button - and the service page (reached by **details**) is where a `select`, `text`, `int`, `toggle` or `secret` value is edited. The browser sends its value back under the field's `key`; omitting it means "whatever this service last used", then the configured `default`. A value for a key the service does not declare is refused with a 400 that never echoes the value.

A secret is saved on the service page without starting anything: `PUT /api/services/:id/secret` with `{fieldKey, value}` writes (or clears, with an empty value) the stored secret directly. A running service keeps the environment it was spawned with; the saved value is what the next start reads.

| Field key | Required | Notes |
| --- | --- | --- |
| `key` | yes | `[a-z0-9_]`, max 32 chars, unique per service; the name in the start body |
| `type` | yes | `select`, `secret`, `text`, `int` or `toggle` |
| `label` | yes | what the control shows |
| `default` | no | for `select` it must be one of the option values; a `secret` has none |
| `options` | select | 1-16 entries: `value`, `label`, and the `args` that option appends to `start.args` |
| `env` | secret (yes) / text, int (no) | environment the value is injected into through the supervisor's own environment — never as an argument and never as `--setenv` |
| `args` | no | text/int: argv prefix placed before the value; a field with `env` contributes no argv |
| `true_args` | no | toggle only: argv appended when the box is checked |

Duplicate ids are rejected at startup: `duplicate service ids: a, b`. So are duplicate field keys, a select default outside its options, and using both a `fields:` entry and the deprecated spelling of the same concept.

The older per-service spellings still load and are normalized into fields — `model:` becomes one `select` field with key `model`, `api_key_env:` one `secret` field with key `api_key` — but new services should write `fields:`.

### Service links

When `server.public_url` is set, every card shows the address that service is reachable at from outside the machine, with a copy button. It is derived, never configured: the **origin** of `server.public_url` plus the service id.

```text
https://dashboard.example.com  +  id: my-service   ->   https://dashboard.example.com/apps/my-service
```

The rule is simple: **the id is the last path segment, under a shared `/apps` prefix**. Name a service `my-service` and the proxy must route `location /apps/my-service/` to its port; a copied link that 404s means the id and the proxy path disagree. The prefix keeps an id from colliding with a dashboard route (`/monitor`, `/settings`, ...) — a service called `monitor` is reachable at `/apps/monitor`, never at `/monitor`. Without `server.public_url` the cards show no link at all, and the API reports `link: null` for every service.

### The service builder

Services can also be created and edited from the dashboard instead of by hand. The builder never writes `config/services.yaml`; it owns one file per service under `config/services.d/`:

```text
config/
  services.yaml        # yours, hand-written - the server never rewrites it
  services.d/
    my-service.yaml    # written by the builder: services:\n  - id: my-service ...
```

- Every `*.yaml` inside `services.d/` has the same shape as `services.yaml` and is merged with it at boot, in file-name order. An id defined twice (in either file or across two include files) is a startup error naming both files.
- **Only services living in `services.d/` are editable through the UI.** Cards and service pages for hand-written services show no edit button; their definitions stay exactly where you wrote them. A `PUT` against one of them returns `409`.
- A service that is not fully stopped cannot be edited - the edit button is disabled while it runs, and a manual `PUT` gets `409 stop <id> before editing it`. This keeps the definition on disk identical to what the running process was started with.
- A saved definition is re-validated with the same schema boot uses; if the merged config would refuse to start, the write is rolled back and the form shows the reason (`400 refused: ...`). Stored secrets survive an edit - they live in the database, not in the YAML.
- The builder's form shows the exact command line the service would run with its current defaults, so what you see is what systemd-run will spawn.
- An existing hand-written service moves under builder ownership by moving its entry from `services.yaml` into `config/services.d/<id>.yaml` (the id may exist in only one place) and restarting the server; after that its service page gains the edit button. Deprecated spellings (`model:`, `api_key_env:`) written back through the builder become plain `fields:` lists, and stored secrets are untouched - they are keyed by service id and field key in the database.

## 5. Root directory


`RC_ROOT_DIR` decides where `.env`, `config/`, `logs/` and `dist/client/` are read from. It defaults to the current working directory, which is why `npm start` from the repository root just works:

```bash
RC_ROOT_DIR=/srv/remotecontrol npm start
```

Service logs always land in `<root>/logs/<id>.log`, and the account database always lands in `<root>/<storage.path>/remotecontrol.db`.

## Accounts and sessions

Accounts live in `<root>/<storage.path>/remotecontrol.db`: logins, scrypt password hashes, and the sessions a login created. The file is created on first start and is gitignored.

### First run

An empty database has no accounts, so `GET /api/auth/status` answers `needsBootstrap: true` and the dashboard shows a *create the first account* form. That first account is always an `admin`. After it exists, the same screen is a normal sign-in.

### Roles

| Role | Dashboard | API routes it may call |
| --- | --- | --- |
| `admin` | everything, plus the **Accounts** page and the host *Controls* card | every route |
| `manager` | cards with the on/off switch and **details** (where the logs are), metrics, Settings without *Update now* and without host controls | services, logs, secrets, metrics, update status and check |
| `guest` | cards without metrics, logs or controls | `services:view` only |

The dashboard reads the caller's permission list from `GET /api/auth/session` and hides exactly what the server would refuse. The SSE stream filters per connection the same way: `metrics` frames go only to roles holding `metrics:view`.

Two rules keep the account list from locking you out: the last remaining admin can be neither demoted nor deleted (`409`), and you cannot delete the account you are signed in as. Changing **your own role** revokes your session on purpose, so the page asks you to sign in again.

### Sessions

A session token is 32 random bytes, shown once by `POST /api/auth/login` and stored only as a hash. It stays valid for `auth.session_ttl_hours` and that window is renewed while the token keeps being used. *Sign out* revokes it, a role change revokes every session of that account, and so does an admin resetting someone else's password.

### When nobody can log in

The CLI opens the same database the running service uses, so it works while the server is up:

```bash
npm run users -- list
npm run users -- create operator 'long-enough-password' --role manager   # --role defaults to manager
npm run users -- passwd operator 'a-new-long-enough-password'
```

`auth.token` still authenticates as an admin while you sort the accounts out:

```bash
TOKEN=$(sed -n 's/^RC_AUTH_TOKEN=//p' .env)
curl -s -H "Authorization: Bearer $TOKEN" localhost:8790/api/users
```

To start over: stop the server and delete `data/remotecontrol.db`. The services are systemd scopes and are unaffected; the next start asks for a first admin again.

## 6. Self-update

The dashboard can update the checkout it is running from: fetch the release branches, check out the newest one, pull it, rebuild, and restart the server. It is a plain git fast-forward — no archives, no package registry. The panel lives on the **Settings** page; the code is in `src/update/`.

### What counts as a release

`POST /api/update/check` fetches `update.remote` and lists every branch whose name matches `update.release_pattern`; the first capture group must parse as `major.minor` or `major.minor.patch`. The running version is the `version` field of `package.json`, so the target is the newest release branch whose version is **higher** than the running one. Branches are compared as versions, never as strings: `release_0.10` is newer than `release_0.9`.

Publishing a release means bumping the version and pushing a matching branch — the full checklist is in [RELEASE.md](RELEASE.md):

```bash
# on the development machine
npm version 0.2.0 -m "release v%s"          # bumps package.json, commits, tags v0.2.0
git branch release_0.2.0 && git push origin release_0.2.0
```

On the host, open **Settings**, press *Check for updates*, then *Update now*. The page reloads itself once the new version answers.

### What the update does

1. `git fetch <remote>`, then read the release refs and compare HEAD with the target.
2. `git checkout <target>`, then `git pull --ff-only <remote> <target>` — never a merge: a diverged history stops the update instead of creating a merge commit.
3. `npm install` (only when the incoming commits touched a manifest), then `npm run build`.
4. Restart the server.

Steps 2-4 run in a **separate process** started as its own transient systemd scope (`rc-update.scope`) so it survives the server it restarts. Every step is appended to `logs/update.log` and recorded in `data/update-status.json`, which is what the panel renders — including a run started by a server process that no longer exists. A stale recorded state (a finished run still claiming work, a check made against an older version, an abandoned `checking`) is dropped to `not checked` the next time the status is read; the *reset panel* button does the same through `DELETE /api/update/status`.

### Restart modes

`update.restart_unit` decides how the server comes back:

| How the server runs | `update.restart_unit` | What the runner does |
| --- | --- | --- |
| systemd user service (recommended) | `remotecontrol.service` | `systemctl --user restart remotecontrol` — the only reliable mode |
| `npm start` in a terminal | `""` | sends `SIGTERM` to the old server, then starts `node dist/server/index.js` detached |
| `npm run dev:server` (`tsx watch`) | `""` | nothing: the watcher restarts the server itself |

Set `restart_unit` as soon as you run RemoteControl as a service. Leave it empty while developing.

### Requirements and limits

- `git` on `PATH`, the root directory is a git work tree, and `update.remote` is reachable **from the host** with credentials already configured — the update never prompts for anything.
- A clean working tree unless `update.allow_dirty: true`; a detached HEAD blocks the update as well. Both are reported as `blocked` with the reason.
- The update is a fast-forward, never a merge, so local commits the target does not contain block it too. Merge or rebase them into the target first, or press *force update* — forced means: uncommitted changes go to a `git stash`, local commits stay on their branch, a detached clean HEAD is re-attached. It is refused when the target ref is unreachable or when commits were made while HEAD was detached.
- A second `POST /api/update/apply` while a run is in flight answers `409`. A run that stops reporting for 20 minutes is marked failed.
- `update.enabled: false` keeps the routes but reports `unavailable`.
- `update.auto_check_minutes: 30` makes the server run the check on that schedule; `0` (the default) checks only when the dashboard asks.

### API

| Method | Route | Notes |
| --- | --- | --- |
| GET | `/api/update/status` | last recorded state with the live version overlaid |
| POST | `/api/update/check` | fetch + compare, returns the full status |
| DELETE | `/api/update/status` | `update:apply` only — forgets a recorded state that can no longer be trusted |
| POST | `/api/update/apply` | `202` once the runner started; `409` when blocked or already running; body `{ "force": true }` steps over forceable blockers |
| GET | `/api/update/log` | `?bytes=1024..2097152`, default 65536 — tail of `logs/update.log` |

## 7. Launch

### Development (two processes, hot reload)

```bash
npm run dev:server   # tsx watch -> http://127.0.0.1:8790
npm run dev:web      # vite      -> http://127.0.0.1:5173
```

Open `http://127.0.0.1:5173`: on a fresh database the gate asks you to create the first admin account. Vite proxies `/api` to `http://127.0.0.1:8790`; if you changed `server.port`, point the proxy at the new port:

```bash
RC_PORT=8899 npm run dev:web
```

In this mode the dashboard is not built, so the backend on `:8790` serves only the API.

### Production (one origin)

```bash
npm run build   # tsc -> dist/server, vite -> dist/client
npm start       # node dist/server/index.js
```

`http://127.0.0.1:8790` now serves the API, the SPA, and fallback HTML for client-side routes.

**Restart after every rebuild.** `index.html` is read once at startup, so a fresh build while the old server is still running serves stale asset hashes and the page 404s.

### Run the backend as a systemd user service (optional)

`~/.config/systemd/user/remotecontrol.service`, with `WorkingDirectory` and `RC_ROOT_DIR` pointing at the directory you cloned the repository into:

```ini
[Unit]
Description=RemoteControl dashboard
After=network.target

[Service]
WorkingDirectory=%h/remotecontrol
Environment=RC_ROOT_DIR=%h/remotecontrol
ExecStart=/usr/bin/node dist/server/index.js
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
```

```bash
systemctl --user daemon-reload
systemctl --user enable --now remotecontrol
journalctl --user -u remotecontrol -f
```

To keep RemoteControl and its services running after you log out, enable lingering: `loginctl enable-linger "$USER"`.

With this unit in place, set `update.restart_unit: remotecontrol.service` in `config/config.yaml` so a self-update can restart the unit it lives in ([Self-update](#6-self-update)).

### Serving the dashboard and another service through one tunnel (nginx)

A Cloudflare tunnel maps one hostname to one origin port, so nginx owns that port and splits it by path. The layout below uses the defaults from `config/config.yaml.example` and the example service on `8092`:

| Role | Address |
| --- | --- |
| Tunnel target (nginx) | `127.0.0.1:8080` |
| RemoteControl dashboard | `127.0.0.1:8790` |
| Example service | `127.0.0.1:8092` |
| Future services | pick any free loopback port |

`config/nginx.conf.example` is the template; copy it to your own conf.d path and replace `dashboard.example.com` with your hostname:

```bash
sudo cp config/nginx.conf.example /etc/nginx/conf.d/dashboard.conf
sudo nginx -t && sudo systemctl reload nginx
```

Then point the tunnel at `http://localhost:8080` and make sure the hostname is listed in the tunnel ingress; a hostname that is missing there returns Cloudflare error `1033`.

To add a service: copy the `/apps/my-service/` block, change the location prefix to `/apps/<the service's id>` (that is the link the dashboard publishes for it) and the upstream port, keep the trailing slash on `proxy_pass`, and leave `location /` as the catch-all. Make its bare-path redirect absolute (`return 301 https://$host/apps/<id>/`) — a relative one is expanded with this vhost's own listen port, which a tunnel does not expose. On SELinux systems nginx may not be allowed to bind an unlabelled port or to open outbound connections:

```bash
sudo semanage port -a -t http_port_t -p tcp 8080
sudo setsebool -P httpd_can_network_connect 1   # only if nginx is denied outbound connections
```

### Verify it works

```bash
TOKEN=$(sed -n 's/^RC_AUTH_TOKEN=//p' .env)
curl -s localhost:8790/api/health
curl -s localhost:8790/api/auth/status
curl -s -H "Authorization: Bearer $TOKEN" localhost:8790/api/system
curl -s -H "Authorization: Bearer $TOKEN" localhost:8790/api/users
curl -sN "localhost:8790/api/events?token=$TOKEN" --max-time 5
```

Expected: `{"ok":true}`, `{"needsBootstrap":true}` until the first admin exists and `{"needsBootstrap":false}` after it, a system object containing `hostname`, `cpuModel` and GPU fields, the account list, and an SSE stream that opens with `event: hello` followed by `metrics` events every `sample_interval_ms`.

Signing in as an account instead of using the break-glass token:

```bash
curl -s -X POST localhost:8790/api/auth/login -H 'content-type: application/json' \
     -d '{"login":"admin","password":"at-least-ten-characters"}'
curl -s -H "Authorization: Bearer <token from that response>" localhost:8790/api/auth/session
```

### Stopping

`Ctrl+C` (or `SIGTERM`) stops the sampler and closes the API. Managed services keep running: they are systemd scopes, not children of the server, and they are re-adopted on the next start.

## 8. API route table

All `/api/*` routes except `/api/health` and the three `/api/auth/*` routes that open a session require `Authorization: Bearer <session token>` — the token `POST /api/auth/login` returned — or the break-glass `auth.token`. `EventSource` cannot send headers, so `/api/events` is the only route that also accepts `?token=<token>`; a query token on any other route is ignored. A missing, expired or wrong token returns `401 {"error":"unauthorized"}`; a valid token whose role may not do that route returns `403`.

Every response carries `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy` and a `Content-Security-Policy` (`src/api/security.ts`, mirrored in `config/nginx.conf.example`). The CSP has no third-party origins: the two UI families are self-hosted under `web/public/fonts/` (latin subsets of Chakra Petch 400–700 and IBM Plex Mono 400–600, declared in `web/public/fonts/fonts.css`). To refresh them, fetch the css2 URL for those weights with a Chrome user-agent, keep only the `/* latin */` blocks, download the seven woff2 files into `web/public/fonts/` under the names `fonts.css` already references, and rewrite the `src:` to `/fonts/<name>.woff2`.

| Method | Route | Requires |
| --- | --- | --- |
| GET | `/api/health` | no auth — `{ ok: true }` |
| GET | `/api/auth/status` | no auth — `{ needsBootstrap: boolean }` |
| POST | `/api/auth/bootstrap` | no auth, only while the database is empty — `{ login, password }` → the first admin |
| POST | `/api/auth/login` | no auth — `{ login, password }` → `{ token, user, permissions, expiresAt }` |
| POST | `/api/auth/logout` | any session — revokes it |
| GET | `/api/auth/session` | any session — the caller, its permissions and its expiry |
| GET | `/api/system` | `metrics:view` — hostname, CPU model, core count, GPU identity, `server.publicUrl` |
| GET | `/api/services` | `services:view` — all services with status and the derived access `link` |
| GET | `/api/services/:id` | `services:view` — one service |
| POST | `/api/services/:id/start` | `services:control` — 202 while loading, 200 when ready; optional `{"values": {"<field key>": "…"}}` body sets the service's fields |
| POST | `/api/services/:id/stop` | `services:control` — 202 while stopping, 200 when stopped |
| GET | `/api/services/:id/log` | `services:logs` — `?bytes=1024..2097152`, default 65536 |
| GET | `/api/keys` | `services:control` — the stored secrets, one per service and field; what the card prefills its inputs with and copies |
| POST | `/api/services/draft` | `services:control` — validates a builder draft with the boot schema; nothing is written |
| GET | `/api/services/definition/:id` | `services:view` — the stored YAML of a `services.d/` service (409 for hand-written ones) |
| PUT | `/api/services/definition/:id` | `services:control` — creates or replaces a `services.d/<id>.yaml`; 409 while the service runs, 400 when the merged config refuses it (rolled back) |
| GET | `/api/metrics/latest` | `metrics:view` — newest snapshot |
| GET | `/api/metrics/history` | `metrics:view` — `?window=1..240`, default 15 |
| GET | `/api/update/status` | `update:view` — last self-update state plus the running version |
| POST | `/api/update/check` | `update:view` — fetch the release branches and compare them with this checkout |
| DELETE | `/api/update/status` | `update:apply` — forgets a recorded state that can no longer be trusted |
| POST | `/api/update/apply` | `update:apply` — starts an update; `force: true` steps over forceable blockers |
| GET | `/api/update/log` | `update:view` — tail of `logs/update.log` |
| GET | `/api/host/power` | `host:control` — `{ canShutdown, canRestart, detail }`: what logind grants this session |
| POST | `/api/host/shutdown` | `host:control` — 202 once logind accepted, 409 with the reason when it does not |
| POST | `/api/host/restart` | `host:control` — 202 once logind accepted, 409 with the reason when it does not |
| GET | `/api/users` | `users:manage` — every account without its password |
| POST | `/api/users` | `users:manage` — `{ login, password, role }`, 201 |
| PATCH | `/api/users/:id` | `users:manage` — any of `{ login, password, role }`; a role change revokes that account's sessions |
| DELETE | `/api/users/:id` | `users:manage` — 204; 409 for the last admin or for yourself |
| GET | `/api/events` | `services:view` — SSE stream (`hello`, `metrics`, `service`, `notice`, `config` frames; shapes in `src/types.ts`) |

## 9. Installing the dashboard as a phone app (PWA)

The dashboard ships a web manifest and a service worker, so a phone can install it: Android Chrome offers "Install app", iOS Safari has "Add to Home Screen". Page navigations, hashed assets and fonts are cached; `/api/*` including the event stream is never cached.

Two conditions: the origin must be a secure context (HTTPS or `localhost`), and the app must have been opened once while online. The PNG icons are generated from `web/public/icons/icon.svg` with `npm run icons` after editing it.

### What an installed app shows when the host is off

A tunnel in front of a stopped machine answers navigations itself — Cloudflare returns error `1033` as a response that did not fail at the transport level. The service worker therefore judges every navigation response instead of only catching a rejected fetch: unless it is our own HTML at our origin with a 2xx status, it serves the cached shell. Only our own HTML may overwrite that cache, so an error page can never be stored in its place.

Inside the app nothing pretends to know about the host. The last signed-in login and role are kept in `localStorage` for exactly one purpose — deciding between the sign-in form and the console — and are dropped on a real 401 or a sign-out. That identity carries no token and no permissions, so:

- the status badge reads `offline`, and an amber *host unreachable* banner with a **refresh** button replaces the error banner;
- every page renders its navigation and an empty state saying what needs the host; no request is sent for data that cannot arrive;
- counters, telemetry and account lists show nothing rather than zeroes or whatever was last visible.

Pressing *refresh* retries against the live host and returns to the normal console as soon as it answers. A fresh install that was never opened online cannot show any of this — there is no cached shell — so it gets a plain "host unreachable" page from the service worker instead.

## 10. Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `config error: config file not found: ...` | the `.example` files were not copied into `config/` |
| `config error: ... environment variable RC_AUTH_TOKEN is not set` | no `.env` in the root directory, or `RC_ROOT_DIR` points somewhere else |
| `401 unauthorized` in the dashboard | the session token expired (`auth.session_ttl_hours`), was signed out, or the account's role changed; sign in again |
| `403 forbidden` where a control used to be | the role you signed in with does not hold that permission; see [Roles](#roles) |
| Nobody can sign in | `npm run users -- list`, then `npm run users -- passwd <login> <new-password>`; `auth.token` still answers `curl` while you fix it |
| `the last admin account cannot be demoted` or `... cannot be deleted` | create a second admin first |
| `Failed to create bus connection`, `Unknown user` | no systemd user session; run inside a login session where `XDG_RUNTIME_DIR` is set, or enable lingering |
| the *Controls* buttons are greyed out | polkit will not let this session power the machine: `systemctl --dry-run poweroff` says whether it would. The card never falls back to `sudo` |
| the installed app shows Cloudflare's error page instead of the console | the host is off, so the tunnel answered the navigation itself (`1033`). The service worker serves the cached shell for anything that is not our own HTML — if it does not, the app was never opened while online, or an older worker still owns the page: close and reopen it once with the host on |
| `unit rc-x.scope did not become active within 10s` | the command exits immediately; read `logs/<id>.log` and `journalctl --user -u rc-x.scope` |
| Service shows `failed` with a `lastExitCode` | the command itself failed; its output is in the log file |
| `cpu.temperatureC` is `null` | wrong `metrics.cpu.hwmon_label`; list what exists with `cat /sys/class/hwmon/hwmon*/name` |
| `gpu.source: "none"` | no DRM card exposing VRAM nodes and no `rocm-smi` / `nvidia-smi`; set `metrics.gpu.card_path` explicitly |
| Blank page or 404 assets after a rebuild | the server still holds the old `index.html`; restart it |
| `EADDRINUSE` on startup | another instance is running: `ss -ltnp \| grep -E ':8790'` |
| `502` through the tunnel while `http://127.0.0.1:8790/api/health` is fine | nginx cannot reach the upstream: `sudo setsebool -P httpd_can_network_connect 1`, and label the listen port with `sudo semanage port -a -t http_port_t -p tcp 8080` |
| Cloudflare `error code: 1033` | the hostname is missing from the tunnel ingress, or nothing listens on the origin port |
| A card shows no service link | `server.public_url` is unset in `config/config.yaml`; see [Service links](#service-links) |
| A copied service link 404s or opens the dashboard | the proxy has no `location /apps/<id>/` for that service id — fix the vhost or rename the service |
| A service link loads forever on a bare path | its redirect is relative (`return 301 /apps/<id>/`), so nginx expands it with this vhost's own listen port; make it absolute (`https://$host/apps/<id>/`) |
| `no log file yet` | the service never started, or `RC_ROOT_DIR` changed and the logs live under the old root |
| Self-update reports `git is unavailable or this checkout is not a git work tree` | `git` is not on `PATH`, or the directory was copied instead of cloned |
| `git fetch failed: ...` | the host cannot reach `update.remote` or has no credentials for it; test by hand with `git -C <root> fetch origin` |
| `no release branch newer than v0.1.0 was found` | nothing matching `update.release_pattern` was pushed, or its `package.json` version is not higher; list what exists with `git -C <root> ls-remote --heads origin` |
| `the working tree has uncommitted changes` | commit or stash first, set `update.allow_dirty: true`, or press *force update* in the panel |
| `HEAD is detached; check out a branch first` | the server runs on a detached commit; `git switch release_0.1` (or your development branch) before updating |
| `'release_0.5.1' has 2 local commit(s) that 'release_0.5.2' does not contain` | merge or rebase them into the target branch, or press *force update* to leave those commits on their branch |
| `Update now` stays disabled with `409` | a run is already in flight, the check reported a blocker, or the signed-in account is not `admin` |
| The panel shows a version that is not the one running | press *Check for updates*, or *reset panel* if it does not recover |
| The update finished but the server did not come back | set `update.restart_unit`, then read `logs/update.log` and `journalctl --user -u remotecontrol` |
| The panel stays on `applying…` | the runner died mid-run; read `logs/update.log`. It is marked failed after 20 minutes |
| `update runner not found; run npm run build first` | `dist/server/update/runner.js` is missing; run `npm run build` |
