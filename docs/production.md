# Production deployment

`compose.production.yaml` runs the sync server and the reading app on one
domain behind nginx, with a Let's Encrypt certificate that renews on its own.
It uses the published images, pinned by digest; nothing is built on the host.

- `https://<domain>/` is the reading app.
- `wss://<domain>/ws` is the sync server.

**Single instance, not highly available.** One sync server keeps every group
in memory. A restart, an upgrade or a crash ends every live group. For Redis
and several instances see the [operator guide](operator-guide.md#several-instances);
this stack doesn't cover them.

**The development compose files (`compose.yaml`, `compose.redis.yaml`,
`compose.multi.yaml`) must not be exposed to the internet.** They use public
development keys and secrets. Use this stack instead.

The reasoning behind the design is in
[ADR 0033](decisions/0033-tls-certificates-in-the-production-compose.md) and
[`docs/issues/174/architecture.md`](issues/174/architecture.md).

## What runs

```
internet ─ 80 ─▶ nginx ─ /.well-known/acme-challenge/ → challenge files (renewals)
         │             └ anything else → 301 to https://<domain>
         └ 443 ▶ nginx ─ = /ws → sync-server (WebSocket)
                       ├ = /health, = /ready → 404
                       └ /   → reader (GET and HEAD only)
certbot: renews every 12 h through nginx; copies the new certificate for nginx
```

| Service             | Image                                      | Role                                                                           |
| ------------------- | ------------------------------------------ | ------------------------------------------------------------------------------ |
| `nginx`             | `nginxinc/nginx-unprivileged` 1.30         | TLS, routing, per-IP limits. The only service with ports (80, 443, IPv4 only). |
| `certbot`           | `certbot/certbot` 5.10                     | Renews the certificate. Never issues one.                                      |
| `certbot-bootstrap` | the same certbot image                     | Gets the first certificate. Runs only when you run it (profile `bootstrap`).   |
| `sync-server`       | `ghcr.io/mosherw/sync-system-server` 1.1.0 | The sync server, in-memory store.                                              |
| `reader`            | `ghcr.io/mosherw/sync-system-reader` 1.0.0 | The reading app.                                                               |

Every service runs read-only, with all capabilities dropped,
`no-new-privileges`, a memory and process limit, and log rotation
(`json-file`, 3 files of 10 MB). No container gets the Docker socket.

## Prerequisites

- A Linux host with a public IPv4 address, Docker Engine and Docker Compose
  v2.24 or later (`docker compose version`).
- A DNS **A record** for your domain pointing to the host. IPv6 is not
  served: don't add an AAAA record.
- Ports 80 and 443 open to the internet and free on the host. Port 80 is
  needed for the first certificate and for every renewal.

## Prepare the host

Run these as root (or with `sudo`).

1. Get the files. The stack mounts its nginx and certbot scripts from the
   clone, and the certbot scripts run as root inside their container, so the
   clone must be writable only by root:

   ```sh
   git clone https://github.com/MosheRW/sync-system /opt/sync-system
   cd /opt/sync-system
   ```

2. A directory for the host files, outside the clone:

   ```sh
   install -d -m 700 /etc/sync-system
   ```

3. The apps registry. Start from the `reading-app` entry of
   [`config/apps.example.json`](../config/apps.example.json) and give it a new
   key from `openssl rand -base64 32` (see
   [Config file](operator-guide.md#config-file-registered-client-apps)). Add
   your other apps, each with its own key. The file must be readable by uid
   1000 (the server's `node` user):

   ```sh
   install -m 400 -o 1000 -g 1000 /dev/null /etc/sync-system/apps.json
   # then write the JSON into it, e.g. with an editor run as root
   ```

4. The token secret, as in
   [Passing secrets to the container](operator-guide.md#passing-secrets-to-the-container):

   ```sh
   install -m 400 -o 1000 -g 1000 /dev/null /etc/sync-system/token-secret
   sh -c 'openssl rand -base64 32 > /etc/sync-system/token-secret'
   ```

5. The env file, mode 600, outside the clone:

   ```sh
   install -m 600 deploy/production/production.env.example /etc/sync-system/production.env
   ```

   Edit it: set your domain, your email, `ACME_AGREE_TOS=yes`, and
   `READER_SYNC_API_KEY` to the `reading-app` key from step 3. Never set
   `COMPOSE_PROFILES` in it (see [Security notes](#security-notes)).

Every command below uses this prefix:

```sh
dc="docker compose --env-file /etc/sync-system/production.env -f compose.production.yaml"
```

Instead, you can set `COMPOSE_FILE=compose.production.yaml` and
`COMPOSE_ENV_FILES=/etc/sync-system/production.env` in your shell and run
plain `docker compose`.

## Variables

The env file is read by compose for interpolation only; no container gets it
as a whole. A missing required value stops every compose command before it
does anything, with `required variable X is missing a value: ...`.

| Variable                                                          | Required | Default                     | What                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------------------------------------------------- | -------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SYNC_DOMAIN`                                                     | yes      | -                           | The public domain, a lowercase DNS name with at least one dot (`sync.example.org`).                                                                                                                                                                                                                                                                                             |
| `ACME_EMAIL`                                                      | yes      | -                           | Email for the Let's Encrypt account.                                                                                                                                                                                                                                                                                                                                            |
| `ACME_AGREE_TOS`                                                  | yes      | -                           | Exactly `yes`: you accept the [Let's Encrypt Subscriber Agreement](https://letsencrypt.org/repository/).                                                                                                                                                                                                                                                                        |
| `ACME_STAGING`                                                    | no       | `0`                         | `1` gets the first certificate from the staging server (not trusted by browsers), for a trial run.                                                                                                                                                                                                                                                                              |
| `SYNC_APPS_FILE`                                                  | yes      | -                           | Host path of the apps registry, mounted read-only.                                                                                                                                                                                                                                                                                                                              |
| `SYNC_TOKEN_SECRET_FILE`                                          | yes      | -                           | Host path of the token secret file, passed as a compose secret (`TOKEN_SECRET_FILE` in the server).                                                                                                                                                                                                                                                                             |
| `READER_SYNC_API_KEY`                                             | yes      | -                           | The `apiKey` of the reader's entry in the apps registry. Public: it ships in every page.                                                                                                                                                                                                                                                                                        |
| `SYNC_SERVER_IMAGE`                                               | no       | `...-server:1.1.0@sha256:…` | The server image, as `X.Y.Z@sha256:<digest>` (see [Upgrade](#upgrade)).                                                                                                                                                                                                                                                                                                         |
| `READER_IMAGE`                                                    | no       | `...-reader:1.0.0@sha256:…` | The reader image, the same way.                                                                                                                                                                                                                                                                                                                                                 |
| `READER_ENTRY`, `READER_BOOK`, `READER_LIBRARY`, `READER_UI_LANG` | no       | reader defaults             | Passed to the reader unchanged ([reader settings](../apps/reader/README.md#configuration)). Empty means the reader default.                                                                                                                                                                                                                                                     |
| `READER_FONTS`                                                    | no       | `self`                      | Where the reader's fonts come from: `self` (bundled, no third-party request), `google` or `system` ([fonts](../apps/reader/README.md#fonts-and-licences)). **`google` sends every visitor's IP address and user agent to Google**, which in the EU likely needs the visitors' consent (GDPR), and means trusting Google's CSS (no SRI); keep `self` unless you have that basis. |
| `READER_RESOURCES_MODE`, `READER_FONT_UI`, `READER_FONT_READING`  | no       | reader defaults             | Your own books and fonts from a folder mounted read-only at `/resources` (uncomment the reader's `volumes:` example in `compose.production.yaml`; [your own books and fonts](../apps/reader/README.md#your-own-books-and-fonts)). Everything in that folder is public to every visitor. Read at startup only: restart the reader after changing it.                             |
| `NGINX_WS_CONN_PER_IP`                                            | no       | `50`                        | Open `/ws` connections per IP (1-100000).                                                                                                                                                                                                                                                                                                                                       |
| `NGINX_WS_RATE`                                                   | no       | `60r/m`                     | `/ws` handshakes per IP, `<n>r/s` or `<n>r/m`.                                                                                                                                                                                                                                                                                                                                  |
| `NGINX_WS_BURST`                                                  | no       | `50`                        | `/ws` handshakes above the rate that are still accepted at once (0-100000).                                                                                                                                                                                                                                                                                                     |
| `NGINX_HTTP_CONN_PER_IP`                                          | no       | `50`                        | Open reader connections per IP (1-100000).                                                                                                                                                                                                                                                                                                                                      |
| `NGINX_HTTP_RATE`                                                 | no       | `20r/s`                     | Reader requests per IP.                                                                                                                                                                                                                                                                                                                                                         |
| `NGINX_HTTP_BURST`                                                | no       | `200`                       | Reader requests above the rate that are still accepted at once (0-100000).                                                                                                                                                                                                                                                                                                      |

The nginx and certbot values are checked before use. A bad value is
reported by name only, never echoed.

## First run

Two steps, the first one by hand:

```sh
$dc run --rm --service-ports certbot-bootstrap
$dc up -d
```

1. `certbot-bootstrap` runs certbot in standalone mode on host port 80 for
   the few seconds of the validation, gets the certificate, copies it for
   nginx and exits. Port 80 must be free and reachable from the internet. It
   does not retry; on a failure it prints certbot's error and what to check.
2. `up -d` starts the stack on HTTPS. `$dc ps` then shows every service
   `(healthy)`, and no `certbot-bootstrap` container.

Then run the [smoke check](#smoke-check).

**Trial with the staging server first** (recommended; failed validations
count against the Let's Encrypt rate limits): set `ACME_STAGING=1`, run both
steps, check the site (your browser warns about the untrusted certificate).
Then switch to production:

```sh
# set ACME_STAGING=0 in the env file, then:
$dc down
$dc run --rm --service-ports certbot-bootstrap   # re-issues from production
$dc up -d
```

**If you run `up -d` first**, nginx has no certificate. It does not start,
the container stays `unhealthy`, and `up -d` fails after about 30 seconds.
Real output (recorded with `SYNC_DOMAIN=sync.test`):

```
 Container sync-system-production-nginx-1 Started
 Container sync-system-production-nginx-1 Waiting
 Container sync-system-production-nginx-1 Error dependency nginx failed to start
dependency failed to start: container sync-system-production-nginx-1 is unhealthy
```

`$dc logs nginx` says why, and repeats it every 5 minutes:

```
sync-system nginx NOT STARTED: no TLS certificate for sync.test
  (expected /etc/nginx/certs/sync.test/fullchain.pem and privkey.pem)
  Get the certificate first (host port 80 must be free and reachable):
    docker compose --env-file <env file> -f compose.production.yaml down
    docker compose --env-file <env file> -f compose.production.yaml run --rm --service-ports certbot-bootstrap
    docker compose --env-file <env file> -f compose.production.yaml up -d
  See docs/production.md, "First run".
```

nginx is not restarted in a loop. Fix: `$dc down`, the bootstrap, `$dc up -d`.
A bad nginx value in the env file takes the same path, with a
`NOT STARTED: config error: <variable> ...` line.

**If you run the bootstrap while the stack is up**, Docker refuses, because
nginx holds port 80. Real output (recorded on a test host that mapped port 80
to 18080; on yours it says `0.0.0.0:80`):

```
Error response from daemon: failed to set up container networking: driver failed programming external connectivity on endpoint sync-system-production-certbot-bootstrap-run-c7914dcf9a6d (251b94c2…): Bind for 0.0.0.0:18080 failed: port is already allocated
```

Run `$dc down` first.

## Smoke check

```sh
sh deploy/production/smoke-check.sh sync.example.org
```

It needs `curl` and checks: the reader over HTTPS with its CSP, the security
headers (each once), the WebSocket handshake (`101`), `/health` and `/ready`
(`404`), `POST /` (`403`), the HTTP redirect, and the challenge path. It
prints the certificate's expiry date (`notAfter`) where curl shows it, and
stops at the first failure. With
`SMOKE_COMPOSE="$dc"` it also checks the modes of the copied certificate and
key in the nginx container (directory `750 0 101`, files `440 0 101`).

For a run on the host itself, `SMOKE_RESOLVE=127.0.0.1` connects there
instead of the DNS answer. `SMOKE_INSECURE=1` (self-signed test certificates
only), `SMOKE_HTTP_PORT` and `SMOKE_HTTPS_PORT` are for local test setups.

## Certificates

- **Renewal** is automatic: `certbot` tries every 12 hours (1 hour after a
  failure) through port 80. A renewed certificate is copied for nginx, and
  nginx reloads it within 30 seconds, without a restart and without dropping
  open WebSocket connections.
- **Check that renewal works:**

  ```sh
  $dc exec certbot /bin/sh /opt/sync-system/certbot.sh dry-run
  ```

  Don't run a bare `certbot renew` instead: until the first real renewal,
  the certificate's stored settings still say "standalone" (from the
  bootstrap), and only the wrapper overrides them with the webroot.

- **The served expiry date:**

  ```sh
  echo | openssl s_client -connect sync.example.org:443 -servername sync.example.org 2>/dev/null | openssl x509 -noout -enddate
  ```

- **Copy the certificate again** (for example after the `nginx-certs` volume
  was removed): `$dc run --rm certbot-bootstrap`. Without `--service-ports`
  it publishes no port and issues nothing; it only copies the existing
  certificate, and nginx reloads it within 30 seconds.
- **Change the domain:** update the DNS record and `SYNC_DOMAIN`, then
  `$dc down`, the bootstrap, `$dc up -d`. nginx never serves the old
  domain's certificate: it waits (`NOT STARTED`) until the new one exists.
  Then remove the old domain's key and certificate, which otherwise stay in
  the volumes:

  ```sh
  $dc run --rm --no-deps --entrypoint certbot certbot delete --non-interactive --cert-name old.example.org
  $dc run --rm --no-deps --entrypoint rm certbot -rf /nginx-certs/old.example.org
  ```

- **Decommission:** `$dc down -v` removes the containers and the three
  volumes, including every private key and the ACME account key. Then delete
  `/etc/sync-system`.

## Rate limits

nginx limits each client IP; the sync server's own limits stay in force
(`MAX_CONNECTIONS`, each app's `maxConnections`, the message rate per
connection, join budgets). nginx can't see messages inside an open
WebSocket.

- The defaults fit about 50 devices behind one IP (a class or a congregation
  on one Wi-Fi). Raise `NGINX_WS_CONN_PER_IP`, `NGINX_WS_BURST` and the
  `NGINX_HTTP_*` values for larger groups behind one NAT; lower
  `NGINX_WS_CONN_PER_IP` if you don't expect shared networks.
- Per-IP limits cap one source only. Many IPs together can still use up the
  reader's connection quota with its public key. Size the reader entry's
  `maxConnections` for your audience and keep it below `MAX_CONNECTIONS`, so
  other apps are not starved.
- A load balancer or CDN in front of this stack makes every client look like
  one IP, so the limits misfire. That setup is out of scope (see
  [Deployment security](operator-guide.md#deployment-security)).
- Over a limit, nginx answers `429`.

## Upgrade

1. Read the [upgrade notes](operator-guide.md#upgrading) and the release
   notes of the new version.
2. Set `SYNC_SERVER_IMAGE` (or `READER_IMAGE`) to the full
   `ghcr.io/mosherw/sync-system-server:X.Y.Z@sha256:<digest>` from the
   release notes. Never a tag alone: tags can move. Check the digest:

   ```sh
   docker buildx imagetools inspect ghcr.io/mosherw/sync-system-server:X.Y.Z
   ```

3. `$dc pull`, then `$dc up -d` at a quiet time. A server restart ends every
   live group; avoid two restarts in quick succession.

An update of the clone (new nginx or certbot files) needs
`$dc up -d --force-recreate nginx certbot`; the changed files are only read
at start.

## Logs and monitoring

- `$dc ps` shows each service's health; `$dc logs <service>` its log.
- nginx writes no access log. Its error log (`warn` and above) can hold
  client IPs; rate-limit rejections are logged below that level. Logs rotate
  at 3 files of 10 MB per service.
- `/health` and `/ready` are not public. Use `$dc ps`, or
  `$dc exec sync-server node -e "fetch('http://127.0.0.1:8080/ready').then(r=>console.log(r.status))"`.

## Backup

Back up `/etc/sync-system` (registry, token secret, env file) and, if you
want to keep the certificate and the ACME account, the `letsencrypt` volume.
Protect both like the token secret: they hold private keys. Groups live in
memory and have nothing to back up.

## Security notes

- The bootstrap is a one-off. Run it only with
  `run --rm --service-ports certbot-bootstrap`, and never set
  `COMPOSE_PROFILES=bootstrap` (in the env file or the shell): `up -d` would
  then start certbot's standalone server next to nginx.
- During the bootstrap, certbot's standalone HTTP server answers on port 80
  for the seconds of the validation. It runs with the same restrictions as
  the renewal service and is removed afterwards.
- The reader's API key is public by design. Its limits come from its entry
  in the apps registry.
- `docker compose config` and `docker inspect` show the env values,
  including `ACME_EMAIL` and the reader key. The token secret is a file and
  never shows.
- The sync server doesn't check the `Origin` of WebSocket clients: other
  apps may connect with their own keys and limits.
- Keep the clone writable only by root, and never expose the development
  compose files.

## Troubleshooting

| Symptom                                                   | Cause and fix                                                                                                                                                           |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The bootstrap fails validation                            | The A record doesn't point to this host yet, or port 80 is blocked (firewall, cloud security group). Check both, then run it again. Use `ACME_STAGING=1` while testing. |
| The bootstrap fails with `too many failed authorizations` | A Let's Encrypt rate limit: wait an hour. The bootstrap never retries on its own.                                                                                       |
| `port is already allocated`                               | nginx (or another program) holds port 80. `$dc down` first.                                                                                                             |
| nginx `unhealthy`, log says `NOT STARTED`                 | No certificate for `SYNC_DOMAIN` (run the bootstrap) or a config error (fix the variable it names). Then `$dc up -d`.                                                   |
| nginx `unhealthy`, no `NOT STARTED` line                  | The certificate watcher stopped, so renewals are not loaded. `$dc restart nginx`, then run the renewal check.                                                           |
| `certbot` logs `renewal failed`                           | Port 80 or DNS changed. Fix it; certbot tries again within an hour. The renewal check shows the details.                                                                |
| The reader can't connect to groups                        | `READER_SYNC_API_KEY` doesn't match the reader entry's `apiKey`, or the entry is missing. Fix the registry or the env file, then `$dc up -d`.                           |
