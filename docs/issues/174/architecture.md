# Architecture: production compose with nginx and Let's Encrypt (#174)

Spec: [spec.md](spec.md) (17 ACs, "Decided at Gate 1"). Path: full. No
design step (no UI impact).

## Repo layout

- Layout: **monorepo** (pnpm workspace, `pnpm-workspace.yaml`), with **no
  submodules**: `git submodule status` prints nothing.
- Existing compose files: `compose.yaml`, `compose.redis.yaml`,
  `compose.multi.yaml` (all dev only).
- One issue, one branch, one PR. No linked issues in other repos.

| Area touched              | Path                                                        | Checks                                                                          |
| ------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Production deploy files   | `compose.production.yaml`, `deploy/production/**` (new)     | `docker compose ... config -q`, static tests, smoke check                      |
| Sync server tests (only)  | `apps/sync-server/test/`                                    | `pnpm --filter @mosherw/sync-system-server test`                                |
| Reader tests (only)       | `apps/reader/test/`                                         | `pnpm --filter @mosherw/sync-system-reader test`                                |
| CI workflow               | `.github/workflows/ci.yml` (one line; CODEOWNERS-protected) | repo-hygiene test                                                               |
| Docs                      | `docs/`, `README.md`, `apps/reader/README.md`               | `pnpm lint` (Prettier, `check-links`)                                           |
| Root                      | `.gitignore`                                                | -                                                                               |

Root checks: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`.
There is **no** server or reader application code change, and no image
change.

## Facts verified (the spec's open checks)

1. **`READER_SYNC_URL` and the API key are read at runtime, not baked in.**
   - `apps/reader/Dockerfile` has no `ARG` or `ENV` for them; its header
     says "Configuration comes from env variables only".
   - The reader README's Public image section says the configuration comes
     only from the environment at startup.
   - `server/headers.ts` builds the CSP from the checked sync URL at
     startup, and the config is injected into `index.html` at serve time
     (ADR 0005).
   - So the published image can be pointed at `wss://<domain>/ws` by env.
2. **CSP on the same origin.** `contentSecurityPolicy()` appends the sync
   origin (`wss://<domain>`) to `connect-src 'self'`. That is correct for
   the same host, including browsers that don't count `wss:` as `'self'`.
   - No reader change is needed.
   - nginx must **not** add its own CSP: two CSP headers intersect and would
     break the reader.
3. **Published images and digests.** Checked with
   `docker buildx imagetools inspect`; each matches its GitHub release
   notes:

   | Image                                       | Tag     | Index digest                                                              |
   | ------------------------------------------- | ------- | ------------------------------------------------------------------------- |
   | `ghcr.io/mosherw/sync-system-server`        | `1.1.0` | `sha256:90941bd8965381e49af1b6c68e7a7ec5773498edd51e57e1e1b577abeb3a565c` |
   | `ghcr.io/mosherw/sync-system-reader`        | `1.0.0` | `sha256:9cf851dc645643d2c2969d536eb69f75c4631b58375e25538349acb273d87445` |
   | `nginxinc/nginx-unprivileged` (dev pin)     | `1.30.6-alpine` | `sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03` |
   | `certbot/certbot`                           | `v5.10.0` | `sha256:c5698da859429ccee0fcc299a8000368198222d1f9e789ab6e388b491e8ce06d` |

   - Both GHCR images are `linux/amd64` and `linux/arm64`.
   - The nginx pin is the one `compose.multi.yaml` already uses.
   - The certbot digest comes from the Docker Hub API.
   - The engineer re-checks the nginx and certbot digests with
     `docker buildx imagetools inspect` before committing. Docker Hub auth
     failed on the architect's host, so `docker logout` first if it fails
     there too.
   - Note: reader `1.0.0` predates the schema v2 verse features merged on
     `main` (#123-#125). Production gets those when the next reader image is
     released, by bumping `READER_IMAGE`.
4. **First certificate, and reload without the Docker socket:** see
   [ADR 0033](../../decisions/0033-tls-certificates-in-the-production-compose.md)
   (option 4, manual standalone bootstrap, chosen by the user at Gate 2).
5. **Env-overridable rate limits:** the nginx image's stock
   `/docker-entrypoint.d/20-envsubst-on-templates.sh` renders
   `/etc/nginx/templates/*.template` with only the variables that are
   defined in the environment.
   - `NGINX_ENVSUBST_FILTER` limits rendering to our names, so nginx's own
     `$binary_remote_addr` and similar variables are untouched.
   - The output goes to a tmpfs (`NGINX_ENVSUBST_OUTPUT_DIR`).
   - The values are validated **before** rendering (see Contracts), so a
     bad value can't inject a directive.
6. **Server requirements.** The server reads `TOKEN_SECRET_FILE` (ADR 0024).
   - It refuses the dev key and the dev secret unless `NODE_ENV` is
     `development` or `test`. We set `NODE_ENV: production` explicitly.
   - It does not check `Origin` and ignores client IPs. That is why the
     per-IP limits live at nginx.
   - The server image has no `HEALTHCHECK`, so compose adds the same
     `node -e fetch(/health)` check the dev compose uses.
7. **Reader routes:** `GET` and `HEAD` only (405 otherwise). Its own
   `/health` reveals the reader version, so nginx hides it too.

## Decisions

- **ADR [0033](../../decisions/0033-tls-certificates-in-the-production-compose.md)
  (Proposed; the engineer accepts it in chunk 1): certificate bootstrap and
  reload.**
  - **Decided at Gate 2 by the user: option 4, manual standalone
    bootstrap.** The architect had recommended option 1, a self-managing
    pair with an HTTP-only nginx phase.
  - First run, in two steps:
    1. `docker compose ... run --rm --service-ports certbot-bootstrap`:
       certbot standalone, host port `0.0.0.0:80` to container port 8080.
    2. `docker compose ... up -d`.
  - nginx always starts with HTTPS. With no certificate, it does not start
    nginx and stays `unhealthy` with a clear message, so `up -d` fails.
    There is no HTTP-only mode.
  - The certbot service only renews, every 12 h, with an explicit
    `--webroot -w /var/www/certbot`. That overrides the stored `standalone`
    authenticator.
  - Kept from option 1:
    - no Docker socket;
    - the deploy hook copies only the certificate and key into
      `nginx-certs` (0440 `root:101`), on the first issuance and on every
      renewal;
    - the in-nginx watcher reloads on a change;
    - the ACME account key stays in the `letsencrypt` volume.
- **Security advisory M6** (an internal-only network for sync-server and
  the reader): **declined by the user at Gate 2.** The stack keeps the
  single default network.

Choices the architect made (they are in the spec's remit, so no ADR):

- **File name:** `compose.production.yaml` at the root, next to the dev
  files. Its config files go under `deploy/production/`.
- **Project name:** `name: sync-system-production`, so volume names don't
  depend on the directory.
- **Rate limit defaults:** the values below.
- **No `/health` or `/ready` route:** neither the sync server's nor the
  reader's is exposed (Gate 1 decision 7). Monitoring uses
  `docker compose ps` (the healthchecks) or `docker compose exec`.
- **No `X-Forwarded-For` to upstreams:** the server deliberately ignores
  IPs, and they stay out of the apps (Deployment security).

## Approach

```
internet ──80──▶ nginx :8080 ── /.well-known/acme-challenge/ → acme-webroot (ro)
         │                  └─ everything else → 301 https://$SYNC_DOMAIN$request_uri
         └─443─▶ nginx :8443 ── = /ws        → sync-server:8080 (WebSocket, 120 s)
                            ├─ = /health, = /ready → 404
                            └─ /             → reader:8080 (GET/HEAD only)
first run only (nginx stopped):
internet ──80──▶ certbot-bootstrap :8080 (standalone) ── deploy hook → nginx-certs/<domain>/
running stack:
certbot (loop) ── renew --webroot -w acme-webroot ; deploy hook → nginx-certs/<domain>/ (0440 root:101)
nginx start.sh ── no cert → nginx NOT started, message every 5 min, healthcheck fails (unhealthy)
nginx watcher  ── hash(nginx-certs/<domain>) changed → nginx -t → nginx -s reload
```

- **First certificate (ADR 0033, option 4).**
  - The `certbot-bootstrap` service (`profiles: [bootstrap]`,
    `restart: "no"`) runs `certbot.sh bootstrap`, which calls
    `certbot certonly --standalone --preferred-challenges http
    --http-01-port 8080`.
  - Its only port is `'0.0.0.0:80:8080'`, so no capability is needed and
    there is no `[::]` binding.
  - `docker compose up -d` never starts a profiled service. The operator
    runs it with `run --rm --service-ports certbot-bootstrap` while nginx
    is stopped. Host port 80 must be free, otherwise Docker fails with
    "port is already allocated" and the docs say to run `down` first.
  - It runs as `0:101` with the same hardening as `certbot`. It mounts only
    `letsencrypt`, `nginx-certs` and the scripts (read-only).
  - It passes `--deploy-hook`, so `nginx-certs` is filled on the first
    issuance.
  - If the lineage already exists, it issues nothing: it runs the deploy
    hook to re-copy the certificate into `nginx-certs` and exits 0. Without
    `--service-ports`, this re-copy needs no port. The exception is a
    staging lineage (its renewal file names the staging server) while
    `ACME_STAGING=0`: it then re-issues with `--force-renewal` against
    production.
  - On a failure it prints certbot's error plus hints: DNS A record, port
    80 reachable, Let's Encrypt rate limits, try `ACME_STAGING=1`. It exits
    non-zero and does not retry, because a person is watching.
- **Renewals override the stored authenticator.** `certbot.sh loop` runs
  `certbot renew --cert-name "$SYNC_DOMAIN" --webroot -w /var/www/certbot
  --deploy-hook "/bin/sh /opt/sync-system/deploy-hook.sh" --non-interactive`
  every 12 h. After a failure it waits 1 h and logs one line.
  - The command-line `--webroot -w` overrides the stored
    `authenticator = standalone`, and certbot saves it after the first
    successful renewal.
  - `certbot.sh dry-run` runs the same command with `--dry-run` and no
    hook. It is the documented renewal check.
  - Rejected: editing `renewal/<domain>.conf` with `sed` (it ties us to
    certbot's internal file format), and `certbot reconfigure` at bootstrap
    time (it needs a working webroot, and nginx is not running yet).
  - The loop never issues. Without a lineage it logs the bootstrap
    instruction every hour and waits.
- **nginx without a certificate fails fast and stays down.** `start.sh`
  runs a preflight: env validation (RC1), then
  `/etc/nginx/certs/$SYNC_DOMAIN/fullchain.pem` and `privkey.pem` must
  exist and be readable by uid 101.
  - On failure it does **not** start nginx and does **not** exit. It writes
    one block to stderr: `sync-system nginx NOT STARTED: <reason>`, the
    exact bootstrap command, and "see docs/production.md, First run". It
    repeats the block every 300 s (`sleep & wait`, so `TERM` stops it at
    once).
  - The healthcheck fails, so the container is `unhealthy` within about
    40 s (`start_period` 10 s, `interval` 10 s, `retries` 3). `up -d` then
    fails with "dependency failed to start: ... nginx ... is unhealthy",
    because `certbot` waits for `service_healthy`. `docker compose ps`
    shows `(unhealthy)` and no restart loop.
  - Why not exit: with `restart: unless-stopped`, a container that exits at
    once restart-loops with its health stuck at `starting`, so compose
    waits and `up -d` can hang with no message.
  - Why not `on-failure` or `no`: nginx would then not come back after a
    crash or a host reboot. `restart: unless-stopped` stays.
  - An unreadable certificate gets its own reason: "exists but is not
    readable by uid 101 (expected 0440 root:101); re-run the bootstrap to
    re-copy it".
- **Per-domain certificate directory.** The hook writes to
  `nginx-certs/$SYNC_DOMAIN/`. After a domain change, nginx waits for a
  bootstrap instead of serving the old domain's certificate.

- **Host ports:** only nginx publishes ports, and IPv4 only:
  `'0.0.0.0:80:8080'` and `'0.0.0.0:443:8443'`.
  - The unprivileged image listens on 8080 and 8443 as uid 101, so it needs
    no `NET_BIND_SERVICE`.
  - nginx uses `listen 8080;` and `listen 8443 ssl;`, never `[::]`.
  - An explicit `0.0.0.0` stops Docker from also binding `[::]` on the host.
- **Default HTTPS server:** `ssl_reject_handshake on` for any other SNI.
  The named server is `server_name ${SYNC_DOMAIN}`.
- **Redirects:** they use `${SYNC_DOMAIN}`, never `$host`, so there is no
  Host-header open redirect.
- **Upstream names:** resolved at runtime with
  `resolver 127.0.0.11 valid=10s ipv6=off;` and upstream blocks with
  `zone` plus `server sync-server:8080 resolve;` (open-source nginx 1.27.3
  and later). Recreating the server or the reader on upgrade then needs no
  nginx restart, and nginx starts even before they are up.
- **TLS:**
  - `ssl_protocols TLSv1.2 TLSv1.3`, with the Mozilla intermediate cipher
    list.
  - `ssl_session_cache shared:SSL:10m`, `ssl_session_tickets off`.
  - `http2 on` (WebSocket stays HTTP/1.1, because nginx doesn't offer
    RFC 8441).
  - No OCSP stapling: Let's Encrypt ended OCSP.
  - certbot issues ECDSA keys (`--key-type ecdsa`).
- **Headers on the HTTPS server** (server level, `always`):
  - `Strict-Transport-Security: max-age=31536000`. No `includeSubDomains`
    and no `preload`: the operator's other subdomains are not ours to
    force.
  - `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
    `X-Frame-Options: DENY`.
  - `location /` uses `proxy_hide_header` for the two headers the reader
    also sends (`X-Content-Type-Options`, `Referrer-Policy`), so each
    appears once.
  - The reader's CSP, COOP, CORP and Permissions-Policy pass through
    unchanged.
  - `server_tokens off`.
- **Logs:** `access_log off` (the operator guide's logging rule).
  - `error_log /dev/stderr warn`.
  - `limit_req_log_level info` and `limit_conn_log_level info`, so rate
    rejections don't write client IPs at the default level.
  - Docker `json-file` log rotation (`max-size: 10m`, `max-file: 3`) on
    every service.
- **`/ws` location:**
  - `location = /ws`.
  - `proxy_http_version 1.1`, `Upgrade` and `Connection` through the dev
    `map`.
  - `proxy_connect_timeout 5s`, `proxy_read_timeout 120s`,
    `proxy_send_timeout 120s` (above the 30 s heartbeat).
  - `proxy_buffering off`.
  - `limit_conn ws_conn` and `limit_req zone=ws_req`.
- **`location /`** (reader):
  - `limit_except GET HEAD { deny all; }`.
  - `limit_conn` and `limit_req` from the HTTP zones.
  - `proxy_http_version 1.1` with `Connection ""`.
  - `client_max_body_size 16k` at server level.
- **Old workers after a reload** keep their WebSocket connections until
  those close. That is bounded by the server's session ceiling, and reloads
  happen only on renewal, about every 60 days. No `worker_shutdown_timeout`
  is set, so a renewal never drops a group.

**Rejected:**

- Separate domains: out of scope.
- Exposing `/health` behind an allow-list: Gate 1 decision 7.
- Envsubst at the compose level (a pre-rendered file in git): it would need
  a host step.
- Running nginx as root (the official image) to read keys: more
  capabilities than the unprivileged image.
- A Docker socket: ADR 0033.
- An HTTP-only nginx bootstrap (ADR 0033 option 1): not chosen by the user
  at Gate 2.
- The bootstrap as plain CLI flags
  (`run --rm --no-deps -p 0.0.0.0:80:8080 certbot ...`) instead of a
  profiled service:
  - forgetting `--no-deps` starts nginx, which conflicts on port 80;
  - forgetting `0.0.0.0` also binds `[::]`;
  - a typo can't be tested.
  The profiled service is declarative and covered by the static test.

## Files to create / modify

Create:

- `compose.production.yaml`:
  - four always-on services (`nginx`, `certbot`, `sync-server`, `reader`);
  - one profile-gated one-off service, `certbot-bootstrap`
    (`profiles: [bootstrap]`);
  - three named volumes (`letsencrypt`, `nginx-certs`, `acme-webroot`);
  - one secret (`sync_token_secret`);
  - `name: sync-system-production`;
  - a header comment with the two first-run commands, the run command, and
    "single instance, not HA".
- `deploy/production/production.env.example`: every variable of the
  contract below. Placeholders only (`REPLACE-...`), with comments.
- `deploy/production/nginx/nginx.conf`: main config, mounted at
  `/etc/nginx/nginx.conf`.
  - `pid /tmp/nginx.pid` and temp paths in `/tmp`.
  - `worker_processes auto`, `worker_connections 8192`.
  - It includes exactly `mime.types`, `/etc/nginx/rendered/base.conf` and
    `/etc/nginx/rendered/https.conf`: no `conf.d/` and no glob (RC6).
- `deploy/production/nginx/templates/base.conf.template`, rendered into
  `/etc/nginx/rendered/base.conf`. It holds:
  - the `map` for the upgrade header and the resolver;
  - upstreams `sync_server` and `reader` (`zone`, `resolve`);
  - the four `limit_*_zone` directives and their statuses (429);
  - the port 8080 server (ACME webroot plus redirect);
  - an internal health server on `127.0.0.1:8081` returning 204, not
    published.
- `deploy/production/nginx/templates/https.conf.template`, rendered into
  `/etc/nginx/rendered/https.conf` and always included. It holds:
  - the default `ssl_reject_handshake` server;
  - the named 8443 server, with the locations above;
  - `ssl_certificate /etc/nginx/certs/${SYNC_DOMAIN}/fullchain.pem` and the
    matching `ssl_certificate_key`.
- `deploy/production/nginx/start.sh`: the nginx container's entrypoint
  (`/bin/sh`). In order, it:
  1. runs the preflight:
     - validates the env (contract below);
     - checks that both certificate files in
       `/etc/nginx/certs/$SYNC_DOMAIN/` exist and are readable.
  2. If the preflight fails, it enters the hold described in Approach. It
     never starts nginx and never exits non-zero on its own. A
     `start.sh --check` mode runs only the preflight and exits 1 with the
     same message, for tests.
  3. Otherwise it starts `tls-watch.sh` in the background;
  4. then runs `exec /docker-entrypoint.sh nginx -g 'daemon off;'`.
- `deploy/production/nginx/tls-watch.sh`: the loop.
  - At start it records the `sha256sum` of `fullchain.pem` and
    `privkey.pem`. Every 30 s it compares the hash again.
  - On a change it runs `nginx -t`, then `nginx -s reload`. It records the
    new hash only after both succeed. Otherwise it logs one line and
    retries.
  - Its log lines say only "certificate changed, reloaded" or "reload
    failed, retrying". It never prints a hash or anything else derived
    from the key (L8).
- `deploy/production/certbot/certbot.sh`: the entrypoint of both certbot
  services (`/bin/sh`). Modes are `bootstrap`, `loop` and `dry-run`; any
  other mode exits 2 with a usage line.
  - Every mode validates `SYNC_DOMAIN` (RC1). `bootstrap` also validates
    `ACME_EMAIL` and requires `ACME_AGREE_TOS=yes` and `ACME_STAGING` set to
    `0` or `1`.
  - It traps `TERM` and `INT`.
  - **`bootstrap`:**
    - With no `/etc/letsencrypt/live/$SYNC_DOMAIN/fullchain.pem`, it runs
      `certbot certonly --standalone --preferred-challenges http
      --http-01-port 8080 -d "$SYNC_DOMAIN" --cert-name "$SYNC_DOMAIN"
      --email "$ACME_EMAIL" --agree-tos --no-eff-email --non-interactive
      --key-type ecdsa --deploy-hook "/bin/sh /opt/sync-system/deploy-hook.sh"`,
      plus `--test-cert` when `ACME_STAGING=1`.
    - With a lineage present and `ACME_STAGING=0`, if
      `/etc/letsencrypt/renewal/$SYNC_DOMAIN.conf` names the staging server,
      it runs the same command with `--force-renewal`.
    - Otherwise it runs the deploy hook with
      `RENEWED_LINEAGE=/etc/letsencrypt/live/$SYNC_DOMAIN` (re-copy only).
    - It then prints the next step (`up -d`) and exits 0. On failure it
      prints the hints and exits 1.
  - **`loop`:**
    - It requires a lineage. Without one, it logs the bootstrap
      instruction every 3600 s and waits.
    - It re-copies the certificate if `nginx-certs/$SYNC_DOMAIN/` differs
      from the lineage (`cmp`).
    - It runs `certbot renew --cert-name "$SYNC_DOMAIN" --webroot
      -w /var/www/certbot --deploy-hook "/bin/sh
      /opt/sync-system/deploy-hook.sh" --non-interactive`.
    - Then it sleeps 43200 s, or 3600 s after a failed renew
      (`sleep & wait`).
  - **`dry-run`:** runs the same `renew` with `--dry-run` and without the
    hook, then exits with certbot's status.
- `deploy/production/certbot/deploy-hook.sh`: copies the certificate into
  `nginx-certs`.
  - It requires `RENEWED_LINEAGE` to equal
    `/etc/letsencrypt/live/$SYNC_DOMAIN` exactly, after validating
    `SYNC_DOMAIN` (L8). Otherwise it exits 1 before writing anything.
  - It creates `/nginx-certs/$SYNC_DOMAIN/` with `mkdir -m 0750` and
    `chmod 0750` (owner `root`, group 101).
  - It copies `privkey.pem`, then `fullchain.pem`. For each file it uses
    `umask 0227`, `cat src > tmp` in the same directory, `chmod 0440`, then
    `mv -f`.
  - The result is mode 0440, `root:101` (RC2). It never uses `cp -p` and
    never applies a wider mode.
- `deploy/production/smoke-check.sh`: the POSIX `sh` smoke check, with
  `curl` (see Test plan). When `SMOKE_COMPOSE` is set (the full
  `docker compose --env-file ... -f ...` prefix), it also checks the
  permissions in `nginx-certs` through `exec nginx stat -c '%a %u %g'` and
  fails on any value other than the ones below (RC2):
  - the directory: `750 0 101`;
  - both files: `440 0 101`.
- `apps/sync-server/test/production-compose.test.ts`: static checks (see
  Test plan).

Modify:

- `.gitignore`: add `deploy/production/*.env` (a real env file copied next
  to the example by mistake).
- `.github/workflows/ci.yml`, "Compose files" step: add
  `docker compose --env-file deploy/production/production.env.example -f compose.production.yaml config -q`.
- `apps/sync-server/test/repo-hygiene.test.ts`: the "checks the three
  compose files" test also expects that line (rename it to "four").
- `apps/sync-server/test/unknown-vars.test.ts`: the `sync-server`
  environment of `compose.production.yaml` loads with no config problem,
  using its secret file replaced by a test file.
- `apps/reader/test/compose.node.test.ts` (or a new
  `production-compose.node.test.ts`): `parseReaderConfig` accepts the
  production reader env with no warnings, when it is given
  `SYNC_DOMAIN=sync.example.org` and a 44-character key.
- Docs: see Docs impact.

## Contracts

### Operator configuration (env file, passed with `--env-file`)

Every command is
`docker compose --env-file /etc/sync-system/production.env -f compose.production.yaml <cmd>`.
The docs also show `COMPOSE_FILE` and `COMPOSE_ENV_FILES` so operators can
shorten it.

The env file lives outside the clone, mode 600. `.env*` and
`deploy/production/*.env` are gitignored.

| Variable                 | Required | Default                                                                | Validated by                     | Used for                                                    |
| ------------------------ | -------- | ---------------------------------------------------------------------- | -------------------------------- | ----------------------------------------------------------- |
| `SYNC_DOMAIN`            | yes      | -                                                                      | compose `:?`; nginx and certbot scripts: lowercase DNS name, at least one dot, no IP | `server_name`, redirect, certificate, `READER_SYNC_URL`     |
| `ACME_EMAIL`             | yes      | -                                                                      | compose `:?`; certbot script: no whitespace, contains `@` | Let's Encrypt account                                       |
| `ACME_AGREE_TOS`         | yes      | -                                                                      | compose `:?`; certbot script: exactly `yes` | explicit acceptance of the Let's Encrypt Subscriber Agreement |
| `ACME_STAGING`           | no       | `0`                                                                    | certbot script (`bootstrap`): `0` or `1` | bootstrap against the staging CA for a first trial (certificate not trusted); back to `0` plus a bootstrap re-issues from production |
| `SYNC_APPS_FILE`         | yes      | -                                                                      | compose `:?`; the server at startup | host path of the apps registry, mounted `:ro` at `/config/apps.json` |
| `SYNC_TOKEN_SECRET_FILE` | yes      | -                                                                      | compose `:?`; the server (ADR 0024) | host path of the token secret, a compose secret; the server gets `TOKEN_SECRET_FILE=/run/secrets/sync_token_secret` |
| `READER_SYNC_API_KEY`    | yes      | -                                                                      | compose `:?`; the reader         | public key of the reader's own app entry in the registry    |
| `SYNC_SERVER_IMAGE`      | no       | `ghcr.io/mosherw/sync-system-server:1.1.0@sha256:90941bd8…565c`        | -                                | upgrades: set a newer `X.Y.Z@sha256:…`                      |
| `READER_IMAGE`           | no       | `ghcr.io/mosherw/sync-system-reader:1.0.0@sha256:9cf851dc…7445`        | -                                | the same for the reader                                     |
| `READER_ENTRY`, `READER_BOOK`, `READER_LIBRARY`, `READER_UI_LANG` | no | reader defaults (empty means unset) | the reader | passed through unchanged                                    |
| `NGINX_WS_CONN_PER_IP`   | no       | `50`                                                                   | nginx `start.sh`: integer 1-100000 | concurrent `/ws` connections per IP                         |
| `NGINX_WS_RATE`          | no       | `60r/m`                                                                | `^[1-9][0-9]{0,5}r/[sm]$`        | `/ws` handshake rate per IP                                 |
| `NGINX_WS_BURST`         | no       | `50`                                                                   | integer 0-100000                 | `/ws` handshake burst (`nodelay`)                           |
| `NGINX_HTTP_CONN_PER_IP` | no       | `50`                                                                   | integer 1-100000                 | concurrent reader connections per IP                        |
| `NGINX_HTTP_RATE`        | no       | `20r/s`                                                                | as above                         | reader request rate per IP                                  |
| `NGINX_HTTP_BURST`       | no       | `200`                                                                  | integer 0-100000                 | reader request burst (`nodelay`)                            |

- The compose file holds the full digests. The table shortens them.
- **Missing required variables:** any compose command fails before it does
  anything, with `required variable X is missing a value: <message>`. Each
  message names the fix (for example "path to the token secret file,
  readable by uid 1000, see docs/production.md").
- **Rate-limit defaults** are sized for one group of about 50 devices behind
  one NAT (a school or a synagogue on one Wi-Fi). The server's own limits
  stay authoritative: `MAX_CONNECTIONS`, per-app `maxConnections`, inbound
  message rate per connection, and join budgets.
  - nginx can't limit messages inside an open WebSocket; the server does
    that.
  - The docs say when to raise the values (bigger groups behind one NAT)
    and that an outer load balancer breaks per-IP limits (link to
    Deployment security).
- **Validation before rendering:** the `start.sh` preflight checks every
  value that reaches an nginx template against its pattern (RC1).
  - On a bad value it writes `config error: NGINX_WS_RATE must look like
    60r/m` (or a similar line) and enters the hold: nginx is not started and
    the container goes `unhealthy`.
  - `start.sh --check` exits 1 with the same line.
  `NGINX_ENVSUBST_FILTER` is `^(SYNC_DOMAIN|NGINX_(WS|HTTP)_)`.

### Service contract (compose)

| Service       | Image (pinned by digest)                            | Ports              | User         | Hardening                                                                                                     | Healthcheck                                    | Memory |
| ------------- | --------------------------------------------------- | ------------------ | ------------ | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ------ |
| `nginx`       | `nginxinc/nginx-unprivileged:1.30.6-alpine@sha256:f5116ed4…` | `0.0.0.0:80:8080`, `0.0.0.0:443:8443` | 101 (image)  | `read_only`; tmpfs `/tmp`, `/etc/nginx/rendered`; `cap_drop: ALL`; `no-new-privileges` | `wget -q --spider http://127.0.0.1:8081/` **and** `pgrep -f tls-watch.sh`; `start_period: 10s`, `interval: 10s`, `retries: 3` | 128m   |
| `certbot`     | `certbot/certbot:v5.10.0@sha256:c5698da8…`          | none               | `0:101`      | `read_only`; tmpfs `/tmp`, `/var/lib/letsencrypt`, `/var/log/letsencrypt`; `cap_drop: ALL`; `no-new-privileges` | `pgrep -f "certbot.sh loop"`                 | 256m   |
| `certbot-bootstrap` (`profiles: [bootstrap]`) | the same certbot image and digest | `0.0.0.0:80:8080` (only with `run --service-ports`) | `0:101` | the same as `certbot`; `restart: "no"`; no `depends_on` | `disable: true` (one-off) | 256m |
| `sync-server` | `${SYNC_SERVER_IMAGE:-…}`                            | none (`expose` only) | node (image) | `read_only`; tmpfs `/tmp`; `cap_drop: ALL`; `no-new-privileges`                                              | `node -e fetch('http://127.0.0.1:8080/health')` | 512m   |
| `reader`      | `${READER_IMAGE:-…}`                                 | none               | node (image) | as the dev reader: `read_only`, `cap_drop: ALL`, `no-new-privileges`                                         | the same fetch                                 | 256m   |

- All services: `pids_limit` and `json-file` log rotation.
- `restart: unless-stopped` on the four always-on services.
  `certbot-bootstrap` has `restart: "no"`.
- `sync-server` environment: `NODE_ENV: production`,
  `SYNC_CONFIG_PATH: /config/apps.json`,
  `TOKEN_SECRET_FILE: /run/secrets/sync_token_secret`, and `HOST`, `PORT`,
  `LOG_LEVEL: info`. Nothing else: the server defaults apply. No
  `TOKEN_SECRET`, no `REDIS_URL`, no dev values.
- `reader` environment: `READER_SYNC_URL: wss://${SYNC_DOMAIN}/ws`,
  `READER_SYNC_API_KEY: ${READER_SYNC_API_KEY:?…}`, the four optional pass
  throughs, and `PORT`, `HOST`. No `env_file`, no `TOKEN_*`. The image sets
  `NODE_ENV=production`.
- Mounts:
  - nginx: the conf, templates and scripts `:ro`; `nginx-certs` and
    `acme-webroot` `:ro`.
  - certbot: its scripts `:ro`; `letsencrypt`, `acme-webroot` and
    `nginx-certs` read-write. Command: `["loop"]`.
  - certbot-bootstrap: its scripts `:ro`; `letsencrypt` and `nginx-certs`
    read-write. No `acme-webroot`, no apps file, no secret. Command:
    `["bootstrap"]`.
  - Both certbot services use the entrypoint
    `["/bin/sh", "/opt/sync-system/certbot.sh"]` and the environment
    `SYNC_DOMAIN`, `ACME_EMAIL`, `ACME_AGREE_TOS`, `ACME_STAGING` only.
- `depends_on`: nginx waits for `sync-server` and `reader` to be
  `service_healthy`; certbot waits for nginx to be `service_healthy`.
- Networks: the default compose network only (security advisory M6 was
  declined by the user at Gate 2). No host networking and no `privileged`.
- **Ports (amends RC5):** `nginx` has exactly `'0.0.0.0:80:8080'` and
  `'0.0.0.0:443:8443'`. The profile-gated `certbot-bootstrap` has exactly
  `'0.0.0.0:80:8080'`. No other service has `ports`.
  - The bootstrap port is published only by an explicit
    `run --service-ports certbot-bootstrap`, never by `up -d`.
  - It can't run while nginx holds port 80.

### First-run and certificate contract (operator commands)

`dc` stands for
`docker compose --env-file <env> -f compose.production.yaml`.

| Situation | Command(s) | Result |
| --------- | ---------- | ------ |
| First run | `dc run --rm --service-ports certbot-bootstrap`, then `dc up -d` | certificate issued, copied to `nginx-certs/<domain>/`; stack up on HTTPS |
| `up -d` with no certificate | (mistake) | `up -d` fails: nginx `unhealthy`; `dc logs nginx` shows `NOT STARTED: no TLS certificate for <domain>` with the bootstrap command. Fix: `dc down`, bootstrap, `up -d` |
| Bootstrap while nginx runs | (mistake) | Docker: `port is already allocated`. Fix: `dc down` first |
| Re-copy the certificate (e.g. `nginx-certs` lost) | `dc run --rm certbot-bootstrap` (no port needed) | the hook re-copies from the lineage, exit 0; the watcher reloads within 30 s |
| Staging to production | set `ACME_STAGING=0`, `dc down`, `dc run --rm --service-ports certbot-bootstrap`, `dc up -d` | the staging lineage is re-issued from production (`--force-renewal`) |
| Domain change | set `SYNC_DOMAIN`, `dc down`, bootstrap, `dc up -d` | new lineage and `nginx-certs/<new domain>/`; nginx never serves the old certificate |
| Renewal check | `dc exec certbot /bin/sh /opt/sync-system/certbot.sh dry-run` | certbot's dry-run result through webroot (never a bare `certbot renew` before the first real renewal) |
| Renewal | automatic every 12 h | the hook copies, the watcher runs `nginx -t` and `reload`, with no restart |

### Public routes (contract)

| Request                                              | Response                                                        |
| ---------------------------------------------------- | --------------------------------------------------------------- |
| `http://<any host>/.well-known/acme-challenge/<t>`   | the file from `acme-webroot`, or 404                            |
| `http://<any host>/<anything else>`                  | `301 https://$SYNC_DOMAIN/<same path and query>`                |
| `https://$SYNC_DOMAIN/ws` with an Upgrade            | `101`, proxied to `sync-server:8080/ws`                         |
| `https://$SYNC_DOMAIN/health`, `/ready`              | `404` (nginx)                                                   |
| `https://$SYNC_DOMAIN/<anything else>` GET or HEAD   | proxied to the reader                                           |
| other methods on the reader                          | `403` (nginx `limit_except`)                                    |
| over a per-IP limit                                  | `429`                                                           |
| TLS with any other SNI, or no SNI                    | handshake rejected                                              |

No other sync-server path is reachable. The server's other paths are 404
anyway.

No protocol, API or message contract changes.

## Data model changes

None. Storage stays in memory, with one instance.

## Docker / compose impact

- New `compose.production.yaml` (four always-on services and the
  profile-gated `certbot-bootstrap`) and `deploy/production/`.
- The dev compose files are unchanged.
- No Dockerfile change and no new image build.
- CI validates the new file with `config -q`.

## Docs impact

- **New `docs/production.md`** (the production deployment guide). It
  covers:
  - prerequisites: a DNS **A record** only (IPv4, Gate 1), ports 80 and 443
    open, Docker Engine with Compose v2.24 or later;
  - what runs, with an architecture sketch;
  - preparing the host files: apps registry (`install -m 400 -o 1000 -g 1000`,
    a reader entry copied from `config/apps.example.json`), token secret
    file (as in the operator guide), and an env file with mode 600 outside
    the clone;
  - the variables table;
  - **first run, in two steps:**
    1. `run --rm --service-ports certbot-bootstrap` (port 80 must be free
       and reachable);
    2. `up -d`;
    then the smoke check. It also shows what happens if `up -d` comes first
    (nginx `unhealthy`, the `NOT STARTED` log line, the fix:
    `down`, bootstrap, `up -d`), quoting the real output the engineer
    records in the smoke run;
  - the `ACME_STAGING=1` trial, and switching from staging to production
    (`down`, `ACME_STAGING=0`, bootstrap, `up -d`);
  - the renewal check, `exec certbot /bin/sh /opt/sync-system/certbot.sh
    dry-run`, with a warning never to run a bare `certbot renew` (the stored
    authenticator stays `standalone` until the first real renewal), and how
    to see the served expiry date;
  - that the bootstrap briefly exposes certbot's standalone server on port
    80, only while it runs;
  - upgrade: bump `SYNC_SERVER_IMAGE` or `READER_IMAGE` to a new
    `X.Y.Z@sha256` from the release notes, then `pull`, then `up -d`. Read
    the server upgrade notes first. A server restart drops every group
    (in memory).
  - logs and their privacy note (the nginx error log can hold client IPs;
    rotation is on);
  - backup: nothing to back up but the host files and the `letsencrypt`
    volume, and the in-memory note;
  - the **single instance, not HA** warning;
  - troubleshooting:
    - DNS and port 80 blocked during the bootstrap;
    - `port is already allocated` (run `down` first);
    - the Let's Encrypt rate limits (use staging first; the bootstrap does
      not retry);
    - `unhealthy` nginx: `NOT STARTED` in the log means the bootstrap or a
      config error, otherwise the watcher;
    - re-copying the certificate (`run --rm certbot-bootstrap`);
    - changing the domain;
  - rate-limit tuning, and the NAT note;
  - the reader key is public (limits come from the apps file);
  - **dev compose files must never be exposed to the internet**.
- **`docs/operator-guide.md`:**
  - "Install with Docker Compose" gets a short pointer to `docs/production.md`
    for the all-in-one stack.
  - "Run with the development compose files" states the dev files must not
    be exposed to the internet.
  - "Deployment security" links the production compose as the reference
    nginx setup.
- **`README.md`:** a "Production" pointer and the dev-compose warning.
- **`apps/reader/README.md`**, Public image: one line linking the production
  compose (same-origin `wss://<domain>/ws`).
- **`docs/conventions.md`:** in the ADR chunk, a "Production compose (#174)"
  section with ADR 0033, the file and directory names, the rate-limit
  defaults, and the next free ADR number set to 0034. Add the commit scope
  `deploy` if the engineer uses it; the plan uses `compose`.
- **`docs/roadmap.md`:** update only if it lists deployment (the engineer
  checks).
- **Changeset:** none. No package changes. A changeset would bump the
  fixed group without code.

## Risks / edge cases

- **Let's Encrypt rate limits** (failed validations per host per hour):
  - the bootstrap does not retry: the operator re-runs it by hand, and the
    docs recommend `ACME_STAGING=1` first;
  - the renewal loop waits 1 h after a failure.
- **Bootstrap exposure:** certbot's standalone HTTP server (Python, uid 0,
  `cap_drop: ALL`, `read_only`, `no-new-privileges`) faces the internet on
  port 80 for the few seconds of a validation. It answers only the ACME
  challenge path, and the container is removed (`--rm`) afterwards.
- **`up -d` before the bootstrap:** nginx holds the published ports while
  it waits, so the bootstrap fails with `port is already allocated` until
  `down`. The `NOT STARTED` message and the docs say so.
- **Stored `standalone` authenticator:** a bare `certbot renew` (an operator
  following generic advice) fails until the first real renewal. The loop
  and the `dry-run` wrapper always pass `--webroot -w`. The docs warn about
  it. The maintainer's manual staging `dry-run` proves the override works.
- **Compose behaviour on an `unhealthy` dependency:** the plan relies on
  `up -d` failing when nginx is `unhealthy`. The engineer records the real
  output in the smoke run. If the installed Compose behaves differently,
  that is a deviation to report, not to work around silently.
- **Watcher not running:** renewals are then not loaded, and the
  certificate expires about 30 days after the first missed reload. The
  nginx healthcheck fails (`unhealthy`). The docs give the renewal check and
  `restart nginx` as the fix. The smoke check prints the certificate expiry.
- **Mismatched cert and key during a copy:** the copies are atomic per file,
  with the key copied first. `nginx -t` fails on a mismatch, the watcher
  keeps the old config and retries 30 s later.
- **Shared NAT:** a class behind one IP can hit the limits. The defaults are
  sized for about 50 devices and documented as tunable.
- **Outer load balancer or CDN** in front: every client then has one IP, so
  the per-IP limits misfire. That is out of scope; the docs warn and link
  Deployment security.
- **Restarts drop groups** (memory store): documented. Upgrades are
  operator actions at quiet times. The Deployment security restart rules
  apply (no two quick restarts).
- **The domain changes:** the per-domain `nginx-certs` path makes nginx wait
  (`NOT STARTED`) until the bootstrap for the new domain has run. It never
  serves the old certificate. The old lineage stays until it is deleted
  (documented).
- **The env file is visible** in `docker compose config` and
  `docker inspect` (only the reader key, which is public, and non-secrets).
  The token secret travels only as a compose secret file.
- **Docker publishes `[::]`** unless the host IP is given: the explicit
  `0.0.0.0:` prevents that, and a test checks it.
- **`read_only` sync-server:** the dev compose doesn't run it read-only. The
  smoke run must prove it starts (tmpfs `/tmp` given).
- **Windows checkouts** (CRLF in scripts): `.gitattributes` already has
  `* text=auto eol=lf`, so the scripts stay LF. `sh` would fail on CRLF.
- **Reader 1.0.0 and server 1.1.0** are compatible: both use protocol 1, and
  `minAppVersion` `1.0.0` in the example entry.
- **No `Origin` check on `/ws`:** the server is client-agnostic and other
  apps may connect. The per-app keys and limits apply. Documented, not
  enforced.

## Security-sensitive areas

Security-sensitive: yes

- **Internet exposure:**
  - new public listeners 80 and 443, routing that hides `/health` and
    `/ready`, and the per-IP limits (`deploy/production/nginx/templates/*`);
  - during the one-off bootstrap only, certbot's standalone server on port
    80 (`certbot-bootstrap` in `compose.production.yaml`,
    `certbot/certbot.sh`).
- **TLS and certificates:** the private key path and permissions (the
  per-domain directory 0750 and the files 0440 `root:101`), the ACME
  account, the stored authenticator override, and the HSTS policy
  (`deploy/production/certbot/*`, `nginx/start.sh`, `nginx/tls-watch.sh`,
  ADR 0033).
- **Secrets and config:** `TOKEN_SECRET_FILE` through compose secrets, the
  apps registry mount, the env file outside git, and no dev key or secret
  (`compose.production.yaml`, `production.env.example`, `.gitignore`).
- **Operator input into nginx config:** the env values are validated before
  envsubst (`nginx/start.sh`).
- **Third-party images** (nginx, certbot) pinned by digest. This adds no npm
  dependencies.
- **Container privileges:** `cap_drop: ALL`, `read_only`,
  `no-new-privileges`, no Docker socket, and both certbot services as
  `0:101`.

### Security controls after the Gate 2 revision

RC1-RC9 from [security.md](security.md) remain required. The revision
changes them as follows. The orchestrator decides on a security re-review.

- **RC1:** applies to `certbot.sh` (every mode, before any certbot call),
  `deploy-hook.sh` and the `start.sh` preflight. A failed `start.sh`
  validation now leads to the hold (nginx not started, `unhealthy`) instead
  of exit 1. `start.sh --check` exits 1 for tests.
- **RC2:** the target is now `nginx-certs/<domain>/`. The directory is 0750
  `root:101` and the files are 0440 `root:101`. The smoke check verifies
  both. The hook also runs on the first issuance (bootstrap).
- **RC5 (amended):** exactly two services have `ports`. `nginx` has
  `0.0.0.0:80:8080` and `0.0.0.0:443:8443`. The profile-gated
  `certbot-bootstrap` has `0.0.0.0:80:8080`, it is published only by
  `run --service-ports`, and it has `restart: "no"`. Every other RC5 rule
  applies to `certbot-bootstrap` too: `read_only`, `cap_drop: ALL`,
  `no-new-privileges`, no `cap_add`, no `env_file`, no socket, and no host
  path.
- **RC6 (tighter):** `nginx.conf` includes exactly `mime.types`,
  `rendered/base.conf` and `rendered/https.conf`. The `active/` directory
  and its glob are gone, along with the tmpfs.
- **L8 (adopted):** the hook requires an exact lineage match, and the
  watcher logs nothing derived from the key or the certificate.
- **M6:** declined by the user at Gate 2 (single default network).
- Unchanged: RC3, RC4, RC7, RC8 and RC9.

## Implementer model

Implementer model: opus

This plan is security-sensitive, it has an open ADR (decided at Gate 2,
accepted in chunk 1), it creates about ten new files, and the shell, nginx
and certbot details (the hold state, the authenticator override, the file
modes) can't be checked by unit tests alone. They need a real stack run.

## Test plan

There are no tests for shell or nginx today. The plan uses static vitest
checks (the existing repo-hygiene pattern), `docker compose config`, and a
scripted smoke run on a real stack with a seeded certificate. A real Let's
Encrypt issuance needs a public domain, so it is a documented manual check.

| AC | Check |
| -- | ----- |
| 1, 2 | `production-compose.test.ts` (parsed with `yaml` 2.9.1): exactly four services without `profiles` (`nginx`, `certbot`, `sync-server`, `reader`) plus `certbot-bootstrap` with `profiles: [bootstrap]`, the same image as `certbot`, `restart: "no"` and command `["bootstrap"]`; no `build` key anywhere; every `image` (and every `${…:-default}`) matches `:X.Y.Z@sha256:<64 hex>` or `vX.Y.Z@sha256:`. CI line `docker compose --env-file deploy/production/production.env.example -f compose.production.yaml config -q`. |
| 3 | Test: exactly `nginx` (`'0.0.0.0:80:8080'`, `'0.0.0.0:443:8443'`) and the profile-gated `certbot-bootstrap` (`'0.0.0.0:80:8080'` only) have `ports`; no other service does. Smoke: after `up -d`, `docker compose ps` shows no other published port and no `certbot-bootstrap` container. |
| 4 | Smoke: `GET https://<domain>/` is 200 and carries the reader CSP with `connect-src 'self' wss://<domain>`; the `/ws` handshake (curl, `Upgrade: websocket`, `Sec-WebSocket-Version: 13`) is `101`. Test: `proxy_read_timeout 120s` in `location = /ws`. |
| 5 | Smoke: `/health` and `/ready` are 404 on 443; `POST /` is 403. Test: there is no `location` other than `= /ws` that proxies to `sync_server`. |
| 6 | Smoke: `http://<domain>/x?y=1` is `301` to `https://<domain>/x?y=1`; `http://…/.well-known/acme-challenge/nope` is 404, not 301. |
| 7 | Manual (maintainer, real domain, staging first): on an empty host, `run --rm --service-ports certbot-bootstrap` issues the certificate and fills `nginx-certs/<domain>/`, then `up -d` gives HTTPS. Then `ACME_STAGING=0`, `down`, bootstrap (re-issued from production), `up -d`. Local, no certificate: `up -d` fails naming nginx `unhealthy`; `logs nginx` shows `NOT STARTED: no TLS certificate for sync.test` with the bootstrap command and `docs/production.md`; `RestartCount` is 0 (no crash loop); the message is printed once at start (and again after 300 s if left running). Script tests (run with `sh`, skipped where `sh` is missing, always run on the ubuntu CI): `sh start.sh --check` with valid env and no certificate exits 1 with that message; `sh certbot.sh bootstrap` with `ACME_AGREE_TOS=no`, or a bad domain, exits 1 before calling certbot; an unknown mode exits 2; `deploy-hook.sh` with `RENEWED_LINEAGE=/etc/letsencrypt/live/../x` exits 1. Static: the `bootstrap` branch of `certbot.sh` contains `--standalone`, `--http-01-port 8080` and `--deploy-hook`; the `loop` and `dry-run` branches contain `--webroot -w /var/www/certbot` and no `--standalone`. |
| 8 | Local: replace the seeded lineage with a second certificate, then `run --rm certbot-bootstrap` (re-copy, no port). Within 30 s the watcher logs "certificate changed, reloaded" and the new serial is served; nginx `StartedAt` and `RestartCount` are unchanged. Manual (maintainer, after a staging bootstrap): `exec certbot /bin/sh /opt/sync-system/certbot.sh dry-run` succeeds through webroot while the stored authenticator is `standalone`. This proves the override. |
| 9 | Test: `${SYNC_DOMAIN:?`, `${ACME_EMAIL:?`, `${ACME_AGREE_TOS:?`, `${SYNC_APPS_FILE:?`, `${SYNC_TOKEN_SECRET_FILE:?`, `${READER_SYNC_API_KEY:?` are present. Manual: `config -q` with no env file fails and names the variable. |
| 10 | Test: no `TOKEN_SECRET:` key; `TOKEN_SECRET_FILE` and the `secrets` entry are present; `NODE_ENV: production`; the dev key, the dev secret, `apps.dev.json` and `dev-only` appear nowhere in `compose.production.yaml`, `deploy/production/**` or the example env. `unknown-vars.test.ts`: the production server env loads without a problem. |
| 11 | Test: the example env holds every contract variable, and every required value starts with `REPLACE-` or is an example domain or path; `.gitignore` covers `deploy/production/*.env`; the three named volumes are declared and cert paths use them. |
| 12 | Reader test: `parseReaderConfig` on the production env gives `sync.url === 'wss://sync.example.org/ws'` and **0 warnings**. |
| 13 | Test: per service (including `certbot-bootstrap`), `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges:true`, a memory limit, no `env_file`, no `cap_add`; `healthcheck` and `restart: unless-stopped` on the four always-on services; nginx pinned by digest; `nginx.conf` includes exactly the three files (RC6). Template checks: `server_tokens off`, HSTS `always`, no `listen [::`, no `X-Forwarded-For`, no `add_header Content-Security-Policy`. Smoke: the response headers have HSTS once and `nosniff` once. |
| 14 | Test: `limit_conn` and `limit_req` in `= /ws` and `/`, with `${NGINX_…}` names; `sh start.sh --check` with `NGINX_WS_RATE='1;evil'`, and with a domain holding a newline and `;`, exits 1 with `config error` (RC1). Local: a burst over `NGINX_WS_BURST` gets some `429`; with `NGINX_WS_RATE=1;evil` the container logs `NOT STARTED: config error ...` and goes `unhealthy`. |
| 15, 17 | QA reads `docs/production.md` against the list in AC15; `pnpm lint` (Prettier, `check-links`) passes; a test checks that the README and the operator guide link `docs/production.md` and contain the "must not be exposed to the internet" sentence. |
| 16 | `deploy/production/smoke-check.sh <domain>` (`SMOKE_RESOLVE=127.0.0.1` adds `curl --resolve`, `SMOKE_INSECURE=1` allows the seeded self-signed cert for local runs, and `SMOKE_COMPOSE` enables the RC2 `stat` check) runs the checks for AC4-6 and AC13, prints the certificate's `notAfter`, and exits non-zero on the first failure. Plus `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`. |

**Local smoke procedure** (the engineer and QA run it and paste the output
in the PR):

1. Use an env file based on the example, with `SYNC_DOMAIN=sync.test`, a
   temporary apps file whose reader entry holds a 44-character key, and a
   token secret file owned by 1000.
2. **No-certificate start:** with empty volumes, run
   `docker compose … up -d`. Record:
   - the exit code and the output (nginx `unhealthy`);
   - `logs nginx` (the `NOT STARTED` block);
   - `docker inspect -f '{{.RestartCount}}'` on nginx (0).
   Then `down`.
3. **Seed a fake lineage:** with a one-off container (not committed; any
   image with `openssl`), write a self-signed ECDSA certificate for
   `sync.test` into the `letsencrypt` volume at
   `/etc/letsencrypt/live/sync.test/`.
4. **Re-copy through the real hook:** run
   `docker compose … run --rm certbot-bootstrap` (no `--service-ports`).
   It takes the existing-lineage path and exits 0.
5. `docker compose … up -d nginx sync-server reader`. certbot can't reach
   Let's Encrypt locally; its renewal is the manual check.
6. Run `SMOKE_COMPOSE="docker compose …" SMOKE_RESOLVE=127.0.0.1
   SMOKE_INSECURE=1 sh deploy/production/smoke-check.sh sync.test`. It
   includes `750 0 101` for the directory and `440 0 101` for the files.
7. Recreate `sync-server` (`up -d --force-recreate sync-server`) and repeat
   the `/ws` check: it still works without restarting nginx (`resolve`).
8. **Reload path (AC8):**
   - replace the lineage with a second certificate;
   - `run --rm certbot-bootstrap`;
   - wait 30 s;
   - the new serial is served and nginx `StartedAt` is unchanged.
9. **Port conflict:** with nginx up,
   `run --rm --service-ports certbot-bootstrap` fails with `port is already
   allocated`. Record the message for the docs.

## Implementation chunks

1. `docs(adr): accept 0033 tls-certificates-in-the-production-compose`:
   - the ADR status goes to Accepted, with the Gate 2 note: option 4 was
     chosen by the user over the recommended option 1;
   - the `docs/conventions.md` section "Production compose (#174)", with
     the manual standalone bootstrap, `certbot-bootstrap` and the
     next free ADR number set to 0034.
2. `feat(compose): add nginx config and start scripts for production`:
   `deploy/production/nginx/**`: `start.sh` with the preflight, the hold
   and `--check`, plus `tls-watch.sh`.
3. `feat(compose): add certbot bootstrap and renewal scripts`:
   `deploy/production/certbot/**` (`certbot.sh`, `deploy-hook.sh`).
4. `feat(compose): add production compose file and example env`:
   `compose.production.yaml` (including `certbot-bootstrap`),
   `deploy/production/production.env.example`, `.gitignore`.
5. `test(compose): check the production compose, scripts and env example`:
   `production-compose.test.ts` (static checks and the `sh` script tests),
   `unknown-vars.test.ts`, and the reader compose test.
6. `ci: validate the production compose file`: the `ci.yml` line and the
   repo-hygiene expectation.
7. `feat(compose): add production smoke check`:
   `deploy/production/smoke-check.sh`.
8. `docs(compose): document the production deployment`:
   `docs/production.md`, the operator guide, the README, the reader README,
   and the docs-link test, if it isn't in chunk 5.

Every chunk is in this repo (no submodules).
