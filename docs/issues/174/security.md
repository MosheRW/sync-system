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

## Re-review after Gate 2 revision

- Mode: plan, re-review after the user's Gate 2 decisions (not a fail
  round). Reviewed the delta in commit `f78e755`:
  [architecture.md](architecture.md) and
  [ADR 0033](../../decisions/0033-tls-certificates-in-the-production-compose.md)
  (option 4, manual standalone bootstrap).
- **Verdict: PASS.** No critical or high findings. RC1-RC9 stay required,
  with the amendments below. Four new low advisories (N1-N4).
- **M6 (internal-only network): declined by the user at Gate 2.** The
  single default network stays. Residual risk accepted by the user: a
  compromised container (certbot included) can reach `sync-server:8080`
  (`/health`, `/ready`) and the reader directly, and every container has
  outbound internet access. Not re-raised.

### Delta reviewed

**1. `certbot-bootstrap` and the temporary port 80 exposure: acceptable.**

- The exposure is opt-in and short. `profiles: [bootstrap]` keeps it out of
  `up -d`. `run` publishes ports only with `--service-ports`. `restart: "no"`
  and `--rm` mean nothing stays behind, and it can't bind port 80 while
  nginx holds it.
- What faces the internet is certbot's standalone HTTP-01 responder (the
  `acme` library). It answers only the one challenge token for the time of
  the validation, then the process exits. This is the standard,
  widely used certbot bootstrap.
- The blast radius if that responder were exploited: the `letsencrypt`
  volume (ACME account key and TLS key) and `nginx-certs`. That is the
  same material certbot already holds in the renewal service, so there is
  no new asset at risk. It has no apps file, no token secret, no
  `acme-webroot`, no socket, `cap_drop: ALL`, `read_only` and
  `no-new-privileges`, which is the same hardening as the renewal service.
  uid 0 without `CAP_DAC_OVERRIDE` (L1) also applies here.
- Binding `0.0.0.0:80:8080` keeps IPv4 only and needs no
  `NET_BIND_SERVICE`. The profiled service is better than ad-hoc
  `run -p` flags, which can't be tested (the architect's reasoning is
  correct).
- **The RC5 amendment is sound** as written in architecture.md, "Security
  controls after the Gate 2 revision". The amended text is below. N1 adds
  the static checks that keep it opt-in.

**2. Renewals with an explicit `--webroot -w /var/www/certbot`: sound.**

- Command-line options on `certbot renew` override the lineage's stored
  renewal values. certbot saves them after the first successful real
  renewal, not after `--dry-run`. Passing them on every run, as the plan
  does, makes the override independent of the stored file.
- `--deploy-hook` on `certonly` runs on the first issuance and is stored as
  `renew_hook`. certbot skips deploy hooks on `--dry-run`, so "dry-run
  without the hook" is consistent.
- A bare `certbot renew` before the first real renewal would try
  `standalone` on the stored `http01_port = 8080` inside the renewal
  container. Nothing is published there, so it only fails. This is an
  availability concern, not a security one, and the plan documents it.
- `certbot.sh` modes: RC1 validation before any certbot call in every
  mode, any unknown mode exits 2, `TERM`/`INT` trapped. The `bootstrap`
  mode doesn't retry, which protects the Let's Encrypt rate limits. All
  good.
- Detecting a staging lineage from the `renewal/<domain>.conf` file reads
  a certbot-owned file in certbot's own volume, so it is not an untrusted
  input. A false negative only leaves a staging certificate in place.

**3. nginx preflight hold instead of exit: sound. RC1 still holds.**

- Validation runs in `start.sh` **before** `/docker-entrypoint.sh` renders
  the templates. On a bad value nginx is never started, so an injected
  directive can't take effect whether the wrapper exits or holds.
  `start.sh --check` exiting 1 keeps the RC1 static test meaningful.
- While the container holds, ports 80 and 443 stay published but nothing
  listens, so connections are refused. The healthcheck (`wget` on
  `127.0.0.1:8081` **and** `pgrep -f tls-watch.sh`) fails on both counts.
  `start.sh`'s own command line doesn't match `tls-watch.sh`. certbot
  doesn't start (it depends on a healthy nginx), and sync-server and the
  reader publish nothing. No exposure.
- One process sleeping, with a message every 300 s and Docker log rotation,
  is not a resource risk.
- The message content needs N3: name the variable, never echo the value.

**4. Per-domain `nginx-certs/<domain>/`, the deploy hook and L8: sound.**

- `SYNC_DOMAIN` is now a path component in three scripts. The RC1 `case`
  pattern (only `[a-z0-9.-]`, no leading dot, no `..`) rules out `/` and
  `..`, so there is no path traversal, **provided** every script validates
  before building a path. RC1 now says so explicitly.
- Modes: certbot runs as `0:101`, so new files and directories get group
  101 from the process. `umask 0227` plus `cat src > tmp` creates the file
  0440 directly, `chmod 0440` is a no-op safety net, and `mv -f` in the
  same directory is atomic. The directory is 0750 `root:101`, and the
  volume root (`root:root 0755`) lets uid 101 traverse it. nginx can read
  the key and nothing else can.
- Key first, then the full chain. The watcher runs `nginx -t` before
  reload, so a pair that doesn't match is never loaded.
- The deploy hook also runs at the first issuance, so the bootstrap path
  gets the same permission handling as renewals.
- L8 adopted: `RENEWED_LINEAGE` must equal
  `/etc/letsencrypt/live/$SYNC_DOMAIN` exactly, with a script test for
  `/etc/letsencrypt/live/../x`. The watcher logs nothing derived from the
  key or certificate.
- The domain in the path means a domain change never serves the old
  certificate. The old key stays in `nginx-certs/<old>/` (readable only by
  uid 101) and in `letsencrypt`. Docs should say how to remove both (N4).
- See N2 for a stale temp file case.

**5. Regressions against RC1-RC9 and round 1: none found.**

- RC6 is tighter: no `active/` glob and no extra tmpfs.
- RC2, RC1 and L8 are strengthened. RC3, RC4, RC7, RC8 and RC9 are
  unchanged.
- Still open as advisories, not adopted in the revision (unchanged
  severity): L2 (`proxy_pass http://sync_server/ws;`), L4 (the
  `NGINX_ENVSUBST_FILTER` is still unanchored:
  `^(SYNC_DOMAIN|NGINX_(WS|HTTP)_)`), L5 (`return 421;` in the default
  server). M1-M5 are covered by RC1-RC4 and the M3 docs note. L7, L9 and
  L10 are unchanged.

### Amended controls (replace the round 1 text where they differ)

- **RC1 (amended).** The `case` whole-value validation applies to
  `start.sh` (preflight), to `certbot.sh` in **every** mode before any
  certbot call or path use, and to `deploy-hook.sh` before it builds any
  path. (`certbot-loop.sh` from round 1 is now `certbot.sh`.) A failed
  `start.sh` validation leads to the hold, and nginx is never started.
  `start.sh --check` exits 1 for tests. `ACME_EMAIL` is checked on the
  whole value too (reject empty, whitespace or newline, and anything outside
  `[A-Za-z0-9._%+@-]`, with exactly one `@`). `ACME_STAGING` must be exactly
  `0` or `1`, and `ACME_AGREE_TOS` exactly `yes`.
- **RC2 (extended).** Target `nginx-certs/<domain>/`: directory `750 0 101`
  and files `440 0 101`, verified by the smoke check (`SMOKE_COMPOSE`). The
  hook runs on the first issuance, on the bootstrap re-copy, on the loop's
  `cmp` re-copy and on every renewal. All four go through the same
  `deploy-hook.sh` and none has its own copy code.
- **RC5 (amended).** Exactly two services have `ports`: `nginx`
  (`'0.0.0.0:80:8080'`, `'0.0.0.0:443:8443'`) and `certbot-bootstrap`
  (`'0.0.0.0:80:8080'` only). `certbot-bootstrap` has
  `profiles: [bootstrap]`, `restart: "no"`, no `depends_on`, and no service
  depends on it. It mounts only `letsencrypt`, `nginx-certs` and the
  certbot scripts (`:ro`), with no `acme-webroot`, apps file or secret. Its
  environment is the four certbot variables only. Every other RC5 rule
  applies to it: `read_only`, `cap_drop: [ALL]`, `no-new-privileges:true`,
  no `cap_add`, no `privileged`, no `env_file`, no socket, no host path, no
  `network_mode: host`.
- **RC7 (extended).** The hold and preflight messages, the `certbot.sh`
  hints and the hook never print a variable's value except
  `SYNC_DOMAIN` after it has passed validation. A bad value is reported by
  name only (see N3).

### New findings (all advisory)

| # | Severity | Location | Issue | Fix |
| - | -------- | -------- | ----- | --- |
| N1 | Low | `compose.production.yaml` `certbot-bootstrap`; docs | The exposure stays opt-in only as long as nothing turns the profile on. With `COMPOSE_PROFILES=bootstrap` in the env file or the shell, `up -d` starts the standalone responder next to nginx. That ends in a port conflict or, if nginx is held or stopped, an internet-facing certbot that is left running. `restart: "no"` alone doesn't stop `up` from starting it. | Test: the example env file doesn't set `COMPOSE_PROFILES`, and no repo `.env` sets it. `docs/production.md`: never set `COMPOSE_PROFILES=bootstrap`. Run the bootstrap only with `run --rm --service-ports certbot-bootstrap`. |
| N2 | Low | `deploy-hook.sh` (temp file then `mv -f`) | certbot runs as uid 0 **without** `CAP_DAC_OVERRIDE`. If an interrupted run left a fixed-name temp file (mode 0440), the next `cat src > tmp` can't open it for writing. Every later renewal copy then fails, and the served certificate expires (availability, plus a key copy left behind). | Make the temp name unique (`mktemp` in the target directory, which creates 0600 owned by the writer, then `cat`, `chmod 0440`, `mv -f`), or `rm -f "$tmp"` first. Add a `trap` that removes the temp file on error. RC2's resulting modes don't change. |
| N3 | Low | `start.sh` hold/preflight messages, `certbot.sh` hints | Echoing a rejected value into the log lets a value with a newline forge extra log lines, and `ACME_EMAIL` is operator PII. | Name the variable and the expected format only (`config error: NGINX_WS_RATE must look like 60r/m`), as the plan's example already does. Covered by RC7 (extended). Script test: `start.sh --check` with `NGINX_WS_RATE='1;evil'` must not print `evil`. |
| N4 | Low | Docs, domain change and decommissioning | After a domain change, the old private key stays in `nginx-certs/<old>/` and in `letsencrypt` (`live/`, `archive/`, `renewal/`) for as long as the volumes exist. | `docs/production.md` (domain change): how to remove the old lineage (`certbot delete --cert-name <old>` in the certbot container) and the old `nginx-certs/<old>/` directory. Decommissioning: remove the volumes. |

### Points checked and found fine (delta)

- The hold doesn't leak anything: no listener while held, no restart loop,
  certbot not started, and the apps publish nothing.
- With no `--service-ports`, the bootstrap re-copy publishes no port.
- The bootstrap doesn't mount `acme-webroot`, so it can't plant files that
  nginx serves.
- No new secret, image or dependency. The bootstrap uses the same certbot
  digest.
- The healthcheck for `certbot-bootstrap` is disabled. That is fine for a
  one-off: nothing depends on it.

### Added to the code-mode checklist

- The amended RC1, RC2, RC5 and RC7, and N1-N3 (N4 in the docs).
- `certbot-bootstrap` in the compose file: profile, `restart: "no"`, no
  `depends_on`, the exact port, mounts, environment and hardening.
- `certbot.sh`: validation comes before any certbot call or path use in
  all three modes. `bootstrap` contains `--standalone`,
  `--http-01-port 8080` and `--deploy-hook`. `loop`/`dry-run` contain
  `--webroot -w /var/www/certbot` and never `--standalone`. No retry in
  `bootstrap`.
- `start.sh`: validation and the certificate check happen before
  `/docker-entrypoint.sh` is ever executed, and `--check` exits 1.
- The smoke output: `750 0 101` and `440 0 101`, the `NOT STARTED` block,
  `RestartCount` 0, and the port-conflict message.
