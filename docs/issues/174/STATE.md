# State: #174 feat: production compose with nginx and Let's Encrypt for server and reader
- Path: full
- Phase: validation
- Branch: feat/174-production-compose
- PR: #175
- Plan approved by user: yes
- Security-sensitive: yes (internet exposure, TLS, secrets)
- Review rounds: 1
- Last updated by: qa
## Model log
- pm grooming: sonnet (default) → DONE
- pm spec update: sonnet (default) → DONE
- architect plan: opus (default; security-sensitive) → DONE
- architect revise (Gate 2 decisions): opus (rule: revision of a security-sensitive plan) → DONE
- qa validate (round 1): opus (NEXT_MODEL from engineer; security-sensitive) → PASS
## Open questions
- Resolved at Gate 1: IPv4 only; conservative env-overridable rate limits; /health and /ready private
- Verified by architect: READER_SYNC_URL and key are runtime env (no rebuild); pins server 1.1.0 and reader 1.0.0 by digest (see architecture.md)
- Gate 2 (decided by the user, binding):
  1. ADR 0033: option 4, manual standalone bootstrap (not the recommended
     option 1). Kept from option 1: no Docker socket, the deploy hook copies
     only the cert and key to `nginx-certs` (0440 root:101), the in-nginx
     watcher reload, and the ACME account key only in the certbot volume.
     The HTTP-only nginx bootstrap is removed. The ADR stays Proposed; the
     engineer accepts it in chunk 1.
  2. Security advisory M6 (internal-only network): declined; the single
     default network stays.
  3. Plan otherwise approved; RC1-RC9 remain required (RC5 amended for the
     profile-gated `certbot-bootstrap` port, see architecture.md)
- Security plan review round 1: PASS (0 critical, 0 high, 6 medium, 10 low); required controls RC1-RC9 in security.md are part of the plan
- Security plan re-review after Gate 2 revision: PASS (0 critical, 0 high, 0 medium, 4 new low N1-N4); RC1, RC2, RC5, RC7 amended in security.md ("Re-review after Gate 2 revision"); M6 recorded as declined by the user
## Deviations from plan
- Plan revised after Gate 2 (option 4). The architect chose a "hold"
  (nginx not started, container `unhealthy`) over exit-on-missing-cert:
  an exiting container under `restart: unless-stopped` can make `up -d`
  hang with no message. The orchestrator may confirm with the user.
- Engineer (implementation): chunk order changed slightly: the smoke check
  (`feat(compose): add production smoke check`) was committed before the
  CI chunk, because the chunk 5 tests read `smoke-check.sh`.
- Engineer: one fix commit after chunk 2 (`fix(compose): stop the held
  nginx on the image's quit signal`): the nginx image's `STOPSIGNAL` is
  `SIGQUIT`, so the hold loop traps QUIT as well as TERM and INT; without
  it `docker stop` killed the held container (exit 137).
- Engineer: adopted the cheap advisories L2 (`proxy_pass
  http://sync_server/ws`), L4 (anchored `NGINX_ENVSUBST_FILTER`) and L5
  (`return 421` in the default 443 server), plus N1-N4.
- Engineer: the deploy hook uses `umask 0077` + `mktemp` + `chmod 0440`
  (RC2's second form, as N2 asks) instead of `umask 0227`: with 0227,
  `mktemp` would create the temp file 0400 and uid 0 without
  `CAP_DAC_OVERRIDE` could not write it.
- Engineer: `smoke-check.sh` also takes `SMOKE_HTTP_PORT` and
  `SMOKE_HTTPS_PORT` (default 80/443), for local hosts where 80/443 are
  taken. The nginx `rendered` tmpfs is `uid=101,gid=101,mode=0700`.
- Engineer: the three scripts each carry the same `valid_domain` function
  (a test keeps them identical) instead of a shared file, so each container
  mounts only its own directory.
- Engineer: `docs/roadmap.md` not changed (it lists no deployment item).
## Verification (engineer, 2026-12-03)
- Image digests re-checked anonymously against the Docker Hub registry API
  (`docker buildx imagetools inspect` failed on this host with 401 from the
  stored Docker Hub login): nginx-unprivileged 1.30.6-alpine
  `sha256:f5116ed4…cdf03` and certbot v5.10.0 `sha256:c5698da8…e06d`, both
  match the plan.
- Checks: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`,
  `pnpm audit --audit-level=high` pass; `docker compose --env-file
  deploy/production/production.env.example -f compose.production.yaml
  config -q` passes.
- Local smoke run on this Windows host (Docker Desktop 29.2.0, Compose
  v5.0.2), done with two smoke-only adjustments in a scratch override file
  (not committed): host ports 18080/18443 instead of 80/443 (Windows
  http.sys, PID 4, holds 80 and 443 here), and the nginx and certbot images
  loaded from an anonymous registry download verified against the pinned
  index digests (`docker pull` from Docker Hub fails here with the stored
  login). The app files were bind-mounted from a gitignored path in the
  clone (Docker Desktop hung on bind mounts from other new directories).
  - No certificate, `up -d`: exit 1, `dependency failed to start: container
    sync-system-production-nginx-1 is unhealthy` after about 38 s;
    `logs nginx` shows the `NOT STARTED: no TLS certificate for sync.test`
    block; `RestartCount` 0; certbot stays `Created`.
  - Bootstrap with nginx up: `Bind for 0.0.0.0:18080 failed: port is
    already allocated`, exit 1.
  - Seeded self-signed lineage, `run --rm certbot-bootstrap`: re-copy path,
    exit 0; `up -d` healthy (sync-server starts `read_only`).
  - `smoke-check.sh` (SMOKE_COMPOSE, SMOKE_RESOLVE, SMOKE_INSECURE): all
    checks pass, including `750 0 101` / `440 0 101`. The expiry date is not
    shown by Windows' schannel curl.
  - Other SNI: handshake rejected (curl 35); our SNI with another Host: 421.
    A `/ws` burst gets 429, with HSTS and nosniff on the 429.
  - `up -d --force-recreate sync-server`: `/ws` still 101, nginx
    `StartedAt`/`RestartCount` unchanged.
  - Reload: second certificate (serial 9999), `run --rm certbot-bootstrap`,
    within 35 s the new serial is served, `tls-watch: certificate changed,
    reloaded`, nginx not restarted.
  - Full `up -d`: all four healthy; the certbot loop runs (its renew fails
    on the fake lineage, as expected, and waits 1 h).
  - `NGINX_WS_RATE='1;evil'`: `NOT STARTED: config error: NGINX_WS_RATE
    must look like 60r/m`, `unhealthy`, no restart, `evil` never logged.
- Not run here (manual, maintainer): a real Let's Encrypt issuance on a
  public domain (staging first), the staging-to-production switch, and the
  `certbot.sh dry-run` renewal check through the webroot (AC7, AC8). The
  script tests ran with Git for Windows' `sh` (bash); CI runs them with
  ubuntu's `dash`, and the scripts also ran under busybox `ash` in the
  smoke containers.

## QA verdict (round 1, 2026-12-03): PASS
- Checks: lint, typecheck, test, build, audit (high), `config -q` all pass;
  CI paused repo-wide (workflow_dispatch only), so no PR checks.
- Smoke run repeated by QA (Docker Desktop, ports 18080/18443, local images
  verified against the pinned amd64 manifests): all steps pass, including
  hold/unhealthy, port conflict, re-copy, smoke-check with RC2 modes, 429
  burst, recreate without nginx restart, reload on a new serial, and the
  config-error hold.
- Criteria: 17/17 met; AC7 and AC8 real Let's Encrypt issuance and
  dry-run remain manual for the maintainer.
- Non-blocking: duplicate nosniff on non-upgrade /ws responses; smoke-check
  RC2 step needs MSYS_NO_PATHCONV for docker under Git Bash.
