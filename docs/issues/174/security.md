# Security review (plan): production compose with nginx and Let's Encrypt (#174)

- Mode: plan, round 1
- Reviewed: [architecture.md](architecture.md), [ADR 0033](../../decisions/0033-tls-certificates-in-the-production-compose.md)
  (Proposed), against [spec.md](spec.md)
- Also read: `config/nginx-multi.conf`, `compose.multi.yaml`,
  `.github/workflows/ci.yml`, `.github/CODEOWNERS`, the sync server's HTTP
  and upgrade routing, the reader's `headers.ts` and `handler.ts`, the
  operator guide's "Deployment security", `docs/protocol.md`
- **Verdict: PASS.** No critical or high findings. Medium and low findings
  below. The required controls (RC1-RC9) are part of the plan and are
  checked in code mode.

## Assets and trust boundaries

| Asset | Where | Who must not get it |
| ----- | ----- | ------------------- |
| TLS private key | `letsencrypt` volume (certbot), copy in `nginx-certs` | anyone; only certbot (write) and nginx (read) |
| ACME account key | `letsencrypt` volume only | nginx, the apps, anyone |
| Token secret | host file, compose secret, `/run/secrets/sync_token_secret` in sync-server only | every other container, logs, `compose config`, `inspect` |
| Apps registry (API keys) | host file, mounted `:ro` in sync-server only | other containers |
| Reader API key | env, reader container | none (public by design, ADR/spec) |
| Operator email, domain | env file | low sensitivity (email is operator PII) |
| Availability of groups | one in-memory sync-server | internet clients flooding it |

Boundaries:

1. **Internet to nginx** (80, 443, IPv4). The only untrusted boundary.
2. **nginx to sync-server / reader** on the compose network (`/ws` only, and
   GET/HEAD to the reader).
3. **certbot to the ACME CA** (outbound) and **certbot to nginx** through
   two shared volumes (`acme-webroot`, `nginx-certs`).
4. **Operator to nginx config** through env values rendered by envsubst. The
   operator is trusted; the validation is there against mistakes and copy and
   paste errors, not against an attacker.

## Threats (STRIDE, short)

- **Spoofing:** Host-header redirect to another domain (mitigated: redirects
  use `${SYNC_DOMAIN}`, never `$host`). Unknown SNI served our certificate
  (mitigated: `ssl_reject_handshake` default server).
- **Tampering:** env value that adds nginx directives (RC1). A compromised
  certbot container writes a bad certificate into `nginx-certs` (accepted:
  nginx only reads two PEM files from it, never includes config from it,
  RC6). Request paths that reach a sync-server path other than `/ws`
  (verified: the server routes only `/health`, `/ready` on exact
  `URL.pathname` and the upgrade only on exact `/ws`, so `//ws`, `/ws/`,
  `/%77s` and similar never reach `/health` or `/ready`).
- **Repudiation:** not relevant (`access_log off` by design, privacy rule).
- **Information disclosure:** private key readable by more than nginx (RC2);
  ACME account key in nginx (mitigated: separate volume); token secret in
  `docker compose config` or `docker inspect` (mitigated: compose secret
  file, RC7); reader version through `/health` (mitigated: 404); client IPs
  in nginx error log (documented, rejections at `info`). Credentials in URLs
  that nginx logs on error: none (`docs/protocol.md`: the API key goes only in
  `hello`; QR tickets are in the reader's URL fragment, never sent).
- **Denial of service:** WebSocket handshake floods and held connections
  from one IP (per-IP `limit_req`/`limit_conn`); slow headers (RC4); many
  IPs together (out of scope, residual, see M3).
- **Elevation of privilege:** Docker socket (rejected, ADR 0033); certbot as
  in-container root (accepted with `cap_drop: ALL`, `no-new-privileges`,
  `read_only`, see L1).

## Findings in the plan

No critical. No high.

| # | Severity | Location | Issue (attack / failure scenario) | Fix |
| - | -------- | -------- | --------------------------------- | --- |
| M1 | Medium | architecture.md, Contracts, "Validation before rendering"; `start.sh` | The plan says values are "checked against a pattern" but not how. In POSIX `sh` the obvious `echo "$v" \| grep -Eq '^…$'` matches **per line**: `SYNC_DOMAIN=$'sync.example.org\n;}server{…'` passes because line 1 matches, and the rest is rendered into `server_name`/`return 301`. Same for every `NGINX_*` value. Operator is trusted, so this is a robustness gap, but it is exactly the control the AC14 test claims to prove. | RC1. |
| M2 | Medium | architecture.md, `deploy-hook.sh` ("umask 0227, temp name, `mv -f`"; "result is mode 0440") | `cp` creates the target with the **source** mode masked by the umask: `privkey.pem` is 0600, so the copy is **0400 root**, unreadable by uid 101. HTTPS never activates, and the obvious "fix" under time pressure is `chmod 644` (world-readable key) or running nginx as root. | RC2. |
| M3 | Medium | architecture.md, rate-limit defaults | Residual DoS: `/ws` allows 50 concurrent sockets per IP; the example registry gives the reader `maxConnections: 1000`, so about 20 IPs can hold the reader app's whole connection quota with the public reader key, and about 200 IPs the server-wide `MAX_CONNECTIONS` (10 000). nginx cannot see the app inside the socket. Out of scope to solve (no WAF/CDN), but the operator must know. | Document in `docs/production.md` (rate-limit tuning): per-IP limits cap one source only; size the reader entry's `maxConnections` for the expected audience and keep it below `MAX_CONNECTIONS` so another app is not starved; lower `NGINX_WS_CONN_PER_IP` when no NAT'd classroom is expected. |
| M4 | Medium | architecture.md, Approach (no timeouts listed) | Slow-header / idle keep-alive connections are not covered by `limit_conn` (it applies only after the request line and headers are read and a location matched). nginx defaults are 60 s header and 75 s keep-alive, so one IP can hold many half-open connections against `worker_connections 8192`. | RC4. |
| M5 | Medium | architecture.md, Approach, Headers | `add_header` is inherited from the server level **only if a location defines none**. Any `add_header` later added in `location = /ws`, `/` or `= /health` silently drops HSTS, `nosniff`, `Referrer-Policy` and `X-Frame-Options` for that location. | RC3. |
| M6 | Medium | architecture.md, "Networks: the default compose network only" | sync-server and reader share one network with certbot and have outbound internet access they never need (no Redis, no outbound calls). A compromise of any container (for example certbot, which parses CA responses) can reach `sync-server:8080/health`/`/ready` and the reader directly, and a compromised app container can exfiltrate freely. Defence in depth only. | Advisory: put `sync-server` and `reader` on an `internal: true` network shared only with nginx; nginx and certbot on the default network. Docker DNS (127.0.0.11) and the healthchecks keep working. |
| L1 | Low | ADR 0033, certbot `user: "0:101"` | certbot runs as uid 0 (host root without userns remap). With `cap_drop: ALL`, `no-new-privileges` and `read_only` it has no DAC override, so it only reaches its own root-owned volumes. A non-root uid would need volume pre-initialisation. | Accept. Keep all three hardening options (RC5) and no extra `cap_add`. |
| L2 | Low | `location = /ws` | `proxy_pass http://sync_server;` (no URI) forwards the client's raw URI (`//ws`, `/%77s`). Not exploitable today (server matches exact `pathname`), but couples safety to the server's router. | Advisory: `proxy_pass http://sync_server/ws;` inside `location = /ws` so the upstream always receives `/ws` (plus args). |
| L3 | Low | ACME location on port 8080 | An `alias` without matching trailing slashes is the classic nginx off-by-slash traversal; a regex location could also shadow it. | RC6. |
| L4 | Low | `NGINX_ENVSUBST_FILTER` `^(SYNC_DOMAIN\|NGINX_(WS\|HTTP)_)` | Unanchored at the end: also matches `SYNC_DOMAIN_X` etc. Harmless now (envsubst only replaces names that appear in the templates), but loose. | Anchor it: `^(SYNC_DOMAIN\|NGINX_(WS\|HTTP)_(CONN_PER_IP\|RATE\|BURST))$`. |
| L5 | Low | Default 443 server | With SNI = domain and `Host: other`, nginx selects the `ssl_reject_handshake` default server after the handshake; its behaviour is implicit. | Advisory: add `return 421;` (or `444`) in the default server so the response is explicit. |
| L6 | Low | `nginx.conf` and the stock `/docker-entrypoint.d/` scripts | The image ships `/etc/nginx/conf.d/default.conf` (a server on 8080 serving `/usr/share/nginx/html`). If `nginx.conf` includes `conf.d/*.conf` it becomes a competing server on port 80's listener and can bypass the redirect. | RC6. |
| L7 | Low | `SYNC_SERVER_IMAGE` / `READER_IMAGE` overrides | Defaults are digest-pinned; operator overrides can be tag-only (mutable). | Docs (upgrade section): always set `X.Y.Z@sha256:<digest>` from the release notes, and verify it with `docker buildx imagetools inspect`. |
| L8 | Low | `tls-watch.sh` log line, `deploy-hook.sh` | A hash of `privkey.pem` in logs is not the key, but there is no need to log anything derived from it. `RENEWED_LINEAGE` "outside `/etc/letsencrypt/live/`" check by prefix accepts `/etc/letsencrypt/live/../`. | Log only the certificate's serial or `notAfter`. In the hook, require `RENEWED_LINEAGE` to equal `/etc/letsencrypt/live/$SYNC_DOMAIN` exactly. |
| L9 | Low | Docs | `letsencrypt` volume backups contain the TLS and ACME account private keys; the clone's `deploy/production/*.sh` run inside containers (certbot as root), so a host user who can write the clone gets code execution in them. `ACME_EMAIL` (operator PII) is visible in `docker compose config` and `docker inspect`. | `docs/production.md`: protect backups like the token secret; the clone must be writable only by the operator/root; note what `config`/`inspect` show. |
| L10 | Low | No nginx CSP (deliberate) | nginx-generated responses (`/health` 404, 403, 429, 5xx) carry no CSP. They are static nginx bodies with no user input, so the risk is negligible. Adding a server-level CSP would intersect with the reader's and break it (architect's reasoning is correct). | Accept. Do **not** add a CSP at nginx. |

### Points checked and found fine

- **Redirect host:** `return 301 https://${SYNC_DOMAIN}$request_uri` with a
  validated domain: no open redirect.
- **Header set:** HSTS one year without `includeSubDomains`/`preload` is the
  right default for an operator-owned apex we don't control. `X-Frame-Options:
  DENY` agrees with the reader's `frame-ancestors 'none'`. Hiding the
  duplicate `X-Content-Type-Options` and `Referrer-Policy` from the reader is
  correct. HSTS only on 443, never on 80.
- **Volume separation:** ACME account key only in `letsencrypt` (certbot
  only); nginx gets only `nginx-certs` and `acme-webroot`, both `:ro`.
- **Secrets:** the token secret travels only as a compose secret file; the
  env file is used only for interpolation (`--env-file`), not passed into
  containers; the reader key is public by design. Nothing secret appears in
  `compose config` output.
- **Pins:** all four images by index digest; actions in CI already by SHA.
- **Non-`/ws` exposure:** verified in code (`apps/sync-server/src/http/health.ts`,
  `ws/upgrade.ts`): the server has only `/health`, `/ready`, `/ws`, matched on
  exact `pathname`. Reader `/health` is exact too, and nginx normalises
  `//health`, `/%68ealth`, `/health?x` to `= /health` (404).
- **WebSocket without `Origin` check:** acceptable. No cookies or ambient
  credentials are used (API key in `hello`, tokens in messages), so
  cross-site WebSocket hijacking gives an attacker nothing they don't already
  have with the public key.
- **CI change:** `ci.yml` runs on `workflow_dispatch` only, with
  `permissions: contents: read`, `persist-credentials: false`, and no
  secrets. Adding one `docker compose … config -q` line adds no new action,
  permission, or secret. `.github/` and `repo-hygiene.test.ts` are
  CODEOWNERS-protected: the owner must review them (call it out at Gate 3).
  The example env file read by CI must hold placeholders only.
- **ACME:** `ACME_AGREE_TOS=yes` gate, `--no-eff-email`, 1 h back-off after a
  failure, staging switch.

## Required controls (part of the plan)

- **RC1. Env validation that can't be bypassed.** In `start.sh` and
  `certbot-loop.sh`, validate with `case` on the whole value (which also
  rejects newlines), for example
  `case "$SYNC_DOMAIN" in ''|*[!a-z0-9.-]*|.*|*.|*..*|-*|*-) fail;; *.*) ;; *) fail;; esac`
  plus a total length of at most 253. If `grep` is used, first reject any
  value containing a newline. Same for every `NGINX_*` value (digits only for
  integers, with range checks; `^[1-9][0-9]{0,5}r/[sm]$` for rates). Empty
  values fail or fall back to the documented default **before** rendering,
  and defaults are exported by `start.sh` (or set in compose with
  `${VAR:-default}`), so no unrendered `${NGINX_…}` reaches nginx. Static
  test: a value with an embedded newline and `;` makes `start.sh` exit 1.
- **RC2. Key copy keeps 0440 root:101, never wider.** In `deploy-hook.sh`
  create each temp file with `umask 0227` and a content copy that does not
  inherit the source mode (`cat src > tmp`), or `chmod 0440 tmp` explicitly
  before `mv -f`. Never `chmod` to anything group-writable or
  world-readable, never `cp -p`. Smoke run: `stat -c '%a %u %g'` on both files
  in `nginx-certs` prints `440 0 101`, and the smoke check fails otherwise.
- **RC3. Headers on every 443 response.** No `add_header` inside any
  `location` in `https.conf.template` (or, if one is ever needed, repeat all
  four security headers there). Static test: `add_header` appears only at
  server level. Smoke: HSTS and `nosniff` present once on `/`, on the `/health`
  404 and on a 429.
- **RC4. Client timeouts.** Server level on 8443 and 8080:
  `client_header_timeout 10s; client_body_timeout 10s; keepalive_timeout 15s;`
  (the `/ws` idle time stays governed by `proxy_read_timeout 120s`). Static
  test for the three lines.
- **RC5. Container hardening as planned, nothing added.** Every service:
  `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges:true`, no
  `cap_add`, no `privileged`, no Docker socket or host path other than the
  apps file and the secret, no `network_mode: host`, and **no `env_file:`**
  on any service (each service gets only its listed variables). Only nginx
  has `ports`, exactly `0.0.0.0:80:8080` and `0.0.0.0:443:8443`.
- **RC6. nginx loads only our config.** `nginx.conf` includes only
  `mime.types`, `/etc/nginx/rendered/base.conf` and `/etc/nginx/active/*.conf`
  (no `conf.d/`). Nothing is ever included from `nginx-certs` or
  `acme-webroot`. The ACME location is
  `location ^~ /.well-known/acme-challenge/ { root /var/www/certbot; default_type text/plain; }`
  (`root`, not `alias`; no `autoindex`). Static test for both.
- **RC7. Secrets only through files.** `TOKEN_SECRET_FILE` with a compose
  secret; no `TOKEN_SECRET`, `REDIS_URL` or dev value anywhere; the example
  env holds placeholders only; `deploy/production/*.env` is gitignored. Scripts
  never `set -x` and never print env, key or secret contents.
- **RC8. Rate limits on both locations** as planned (`limit_conn` and
  `limit_req … nodelay` in `= /ws` and `/`, 429 status, `limit_*_log_level
  info`), plus the M3 note in the docs.
- **RC9. Health and server paths private.** `location = /health` and
  `location = /ready` return 404 on 443; `sync_server` is referenced by
  `location = /ws` only (static test, as planned).

## What I will check in code mode

- RC1-RC9 above, each against the diff and the static tests.
- `start.sh`/`certbot-loop.sh` with hostile values (newline, `;`, `}`,
  spaces, empty) and the AC14 `NGINX_WS_RATE=1;evil` case.
- The deploy hook's resulting modes in the engineer's smoke output, and that
  no `chmod` widens them.
- `https.conf.template`: no `$host` in redirects, `ssl_reject_handshake on`
  default server, TLS settings, `server_tokens off`, no `X-Forwarded-For`,
  no CSP, no `listen [::]`.
- `compose.production.yaml`: digests, mounts (`:ro` where planned, ACME
  account volume only in certbot), user, tmpfs, `pids_limit`, log rotation,
  no `env_file`, no extra ports.
- `ci.yml` diff is exactly the one added line (no new action, permission,
  trigger or secret).
- Docs: M3, L7, L9 notes, the "public reader key" and "dev compose must not
  be exposed" statements.
- Scanners: gitleaks on the PR commits, semgrep on the changed files,
  `npm audit --audit-level=high` (no package change is expected).
