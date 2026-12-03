# 0033. TLS certificates in the production compose (bootstrap and reload)

- Status: Proposed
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

1. **Self-managing pair, no socket (recommended).**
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
4. **Manual standalone bootstrap.** Before the first `up`, run
   `docker compose run -p 80:80 certbot certonly --standalone`, then switch
   to webroot renewals.
   - Pros: no conditional nginx config.
   - Cons: the first run takes two steps, and `up -d` before them gives a
     crash-looping nginx. The stored authenticator is `standalone`, so every
     renewal must override it. The reload and key access problems stay.

## Decision

Option 1. It is the only option that meets every constraint: no Docker
socket, no added capability, a one-command first run, a reload only on a
real change and without restarting the stack, and nginx sees only the
certificate and key it serves.

## Consequences

- `deploy/production/nginx/` holds a wrapper and a watcher script, and
  `deploy/production/certbot/` holds the loop and the deploy hook. They are
  plain POSIX `sh`, run with `/bin/sh <file>` (no executable bit needed), and
  covered by the plan's static tests and smoke check.
- Named volumes: `letsencrypt` (certbot state and ACME account, certbot
  only), `nginx-certs` (the served certificate and key, read-only in nginx),
  `acme-webroot` (challenge files, read-only in nginx).
- Verifying renewal: `certbot renew --dry-run` in the certbot container.
  Forcing a reload is never needed. Restarting only nginx is the documented
  fallback.
- Changing the domain issues a new certificate on the next certbot start,
  which the watcher picks up. The old lineage stays in the `letsencrypt`
  volume until it is deleted.
- Moving to a Docker socket or a different ACME client later needs a new
  ADR.
