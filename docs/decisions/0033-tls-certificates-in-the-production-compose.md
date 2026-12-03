# 0033. TLS certificates in the production compose (bootstrap and reload)

- Status: Accepted
- Date: 2026-12-03
- Issue: #174

## Context

The production compose (#174) puts an unprivileged nginx in front of the
sync server and the reader and gets its certificate from Let's Encrypt with
a certbot container (HTTP-01 on port 80, decided at intake). Three things
are not decided by the spec:

1. **First certificate.** nginx refuses to start when an `ssl_certificate`
   file is missing, but HTTP-01 needs a web server on port 80 before the
   certificate exists.
2. **Reload on renewal.** A renewed certificate is only used after
   `nginx -s reload`, and the AC forbids restarting the stack for it. The
   classic way, a certbot hook that runs `docker kill -s HUP nginx`, needs
   the Docker socket in the certbot container, which is root on the host.
3. **Key access.** The nginx image is the unprivileged one already used by
   `compose.multi.yaml` (uid 101, no capabilities). certbot writes
   `privkey.pem` as root with mode 600, so uid 101 cannot read it, and
   mounting all of `/etc/letsencrypt` into nginx would also expose the ACME
   account key.

Constraints: no Docker socket if at all avoidable, `cap_drop: ALL`,
`read_only`, one `docker compose up -d` for the operator if possible, and no
change to the server or reader images.

## Options

1. **Self-managing pair, no socket** (the architect's recommendation, not chosen).
   - nginx starts through a small wrapper (`/bin/sh`, mounted read-only).
     It always serves port 80 (ACME webroot and the HTTPS redirect). The
     HTTPS server block is included only when the certificate files exist.
     A watcher loop in the same container checks a hash of the certificate
     and key every 30 s. When they change, it enables the HTTPS block, runs
     `nginx -t` and then `nginx -s reload` (same container, same uid, no
     socket). nginx keeps the old config if the test or the reload fails,
     and the watcher tries again.
   - certbot runs a loop. On start, if no certificate exists for
     `SYNC_DOMAIN`, it issues one with `certonly --webroot`. After that it
     runs `certbot renew` every 12 h. A failed issuance waits 1 h before the
     next try, to stay inside Let's Encrypt's failed-validation limits.
   - A certbot `--deploy-hook` copies only `fullchain.pem` and `privkey.pem`
     into a dedicated named volume (`nginx-certs`). Each file is written to
     a temp name and then `mv`'d, so the change is atomic. certbot runs as
     `user: "0:101"`, so the copies are `root:101` mode `0440`. nginx can
     read them with no `CHOWN` capability, and nginx never sees the ACME
     account key.
   - First run is just `docker compose up -d`: nginx comes up on HTTP, certbot
     gets the certificate, and HTTPS is on within about 30 s.
   - Pros: no Docker socket; no host script; reloads only when the
     certificate really changed; the same mechanism covers bootstrap,
     renewal, a deleted volume and a changed domain; least privilege on key
     material.
   - Cons: two small shell scripts to maintain. A stopped watcher means no
     reload; the nginx healthcheck also checks that the watcher runs, so
     this shows as `unhealthy`. Up to 30 s of HTTP-only after the first
     issuance.
2. **Docker socket hook.** The certbot deploy hook (or a sidecar such as
   docker-gen) sends `SIGHUP` to nginx through `/var/run/docker.sock`.
   - Pros: an immediate reload, and a widely copied pattern.
   - Cons: whoever controls the certbot container (a compromised image or
     dependency) is root on the host. This contradicts `cap_drop: ALL` and
     the hardening the spec asks for. Bootstrap is still unsolved.
3. **Blind periodic reload.** nginx runs `nginx -s reload` every 6-12 h,
   plus a host bootstrap script (`init-letsencrypt.sh`) that creates a dummy
   self-signed certificate, starts nginx, swaps in the real certificate and
   reloads.
   - Pros: a common tutorial pattern.
   - Cons: it reloads with nothing changed, and each reload leaves old workers
     alive until their WebSocket connections close (up to the 8 h session
     ceiling). The bootstrap is a host script that needs `docker compose
exec` and `openssl` on the host. The key access problem stays.
4. **Manual standalone bootstrap (chosen at Gate 2).** Before the first
   `up`, the operator obtains the first certificate with certbot in
   standalone mode on port 80, then starts the stack, which renews with
   webroot.
   - Pros: no conditional nginx config and no HTTP-only phase: nginx always
     starts with HTTPS or not at all. One issuance path, run by a person who
     sees its output.
   - Cons: the first run takes two steps, and `up -d` before them has no
     certificate to serve. The stored authenticator is `standalone`, so
     every renewal must override it. A certbot HTTP server faces the
     internet for the seconds the bootstrap runs. The reload and key access
     problems remain and need the option 1 mechanisms.

## Decision

Accepted at Gate 2 (2026-12-03): the user chose option 4 over the
recommended option 1.

Option 4, manual standalone bootstrap. **The user chose it at Gate 2**
(2026-12-03) over the architect's recommendation, option 1. The parts of
option 1 that do not depend on how the first certificate is obtained are
kept: no Docker socket, the deploy hook that copies only the certificate and
key into `nginx-certs`, the in-nginx watcher that reloads on a change, and
the ACME account key only in certbot's own volume.

How each con of option 4 is handled:

- **Bootstrap step.** A profile-gated compose service, `certbot-bootstrap`
  (`profiles: [bootstrap]`, so `up -d` never starts it), runs
  `certbot certonly --standalone --http-01-port 8080` with host port
  `0.0.0.0:80:8080`. The first run is:
  1. `docker compose ... run --rm --service-ports certbot-bootstrap`
  2. `docker compose ... up -d`

  It runs as `user: "0:101"` with `read_only`, `cap_drop: ALL` and
  `no-new-privileges`, like the renewal service. Port 8080 inside the
  container needs no capability. It mounts only `letsencrypt` and
  `nginx-certs` (not `acme-webroot`) plus the scripts, read-only. It passes
  `--deploy-hook`, so `nginx-certs` is filled on the first issuance too.
  If the certificate already exists, it issues nothing: it re-copies it into
  `nginx-certs` and exits 0. The one exception is a staging certificate
  while `ACME_STAGING=0`: it then gets a production one with
  `--force-renewal`.

- **Stored `standalone` authenticator.** Every renewal passes
  `--webroot -w /var/www/certbot` explicitly
  (`certbot renew --cert-name <domain> --webroot -w /var/www/certbot
--deploy-hook ...`). Command-line values override the stored renewal
  configuration, and certbot saves them after the next successful renewal.
  The renewal check uses the same wrapper (`certbot.sh dry-run`). This
  does not depend on what the renewal file says, works with any lineage,
  and needs no edit of certbot's internal files. Rejected: rewriting
  `renewal/<domain>.conf` with `sed` (it ties us to certbot's internal file
  format), and `certbot reconfigure` during the bootstrap (it runs a test
  renewal through webroot, and nginx is not running yet at that point).
- **`up -d` with no certificate.** The nginx wrapper checks
  `/etc/nginx/certs/<domain>/fullchain.pem` and `privkey.pem` (present and
  readable) before it starts nginx. If they are missing, it does not start
  nginx and does not exit. It prints one block to stderr ("NOT STARTED: no
  TLS certificate for <domain>", the bootstrap command, and
  `docs/production.md`), repeats it every 5 minutes, and waits for `TERM`.
  The healthcheck fails, so within about 40 s the container is `unhealthy`.
  `up -d` then fails with "dependency failed to start ... nginx is
  unhealthy", because certbot waits for a healthy nginx.
  - Exiting instead is rejected. With `restart: unless-stopped`, nginx
    would restart-loop: compose sees a health status stuck at `starting`
    and waits, so `up -d` can hang with no message.
  - `restart: on-failure:N` or `no` is also rejected. They would cost nginx
    its restart after a crash or a host reboot.
  - Invalid env values take the same path (the message names the variable).
- **Reload and key access.** These work as in option 1. The deploy hook
  copies `privkey.pem`, then `fullchain.pem`, into
  `nginx-certs/<domain>/` (directory 0750, files 0440, `root:101`, atomic
  `mv`). The watcher in the nginx container hashes the two files every
  30 s. On a change it runs `nginx -t` and then `nginx -s reload`. The
  certificate path includes the domain, so after a domain change nginx
  waits for a bootstrap instead of serving the old certificate.

## Consequences

- `deploy/production/nginx/` holds the wrapper (`start.sh`) and the watcher
  (`tls-watch.sh`). `deploy/production/certbot/` holds `certbot.sh`
  (`bootstrap`, `loop`, `dry-run`) and the deploy hook. They are plain
  POSIX `sh`, run with `/bin/sh <file>` (no executable bit needed), and
  covered by the plan's tests and smoke check.
- Named volumes: `letsencrypt` (certbot state and ACME account, certbot
  services only), `nginx-certs` (the served certificate and key, read-only
  in nginx), `acme-webroot` (challenge files, read-only in nginx, not
  mounted in the bootstrap).
- First run, a staging-to-production switch, a domain change, or a lost
  `letsencrypt` volume: run `down`, then the bootstrap, then `up -d`. The
  bootstrap needs host port 80 free, so nginx must be stopped.
- The renewal loop never issues a certificate. Without a lineage it logs
  the bootstrap instruction and waits.
- Verifying renewal: `docker compose ... exec certbot /bin/sh
/opt/sync-system/certbot.sh dry-run`. A bare `certbot renew` must not be
  used until the first real renewal: before that, it would try
  `standalone`.
- During the bootstrap, certbot's standalone HTTP server is reachable on
  host port 80 for the seconds the validation takes. It runs as a one-off
  container with the same hardening as the renewal service. It is the only
  time anything other than nginx faces the internet.
- Moving to a Docker socket, automatic issuance, or a different ACME client
  later needs a new ADR.
