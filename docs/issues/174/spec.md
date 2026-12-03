# Spec: feat: production compose with nginx and Let's Encrypt (#174)

Issue: https://github.com/MosheRW/sync-system/issues/174

## Problem / motivation
The repo ships only dev compose files (`compose.yaml`: loopback ports, public dev secrets; `compose.multi.yaml`: dev nginx LB). There is no supported way to run the sync server and the reader together on one machine and expose them to the internet. Operators must hand-build TLS, a reverse proxy and secret handling, and the reader needs HTTPS (Web Crypto). This issue adds a production compose stack: published images, nginx as the only public entry point, Let's Encrypt TLS, secrets kept outside git.

## Decided at intake (not open)
1. **One domain, path routing, same origin:** `https://<domain>/` goes to the reader, `https://<domain>/ws` goes to the sync server. Any other sync-server path is public only if the architect justifies it (default: none).
2. **TLS:** Let's Encrypt via a certbot container in the compose (HTTP-01 on port 80, automatic renewal, nginx reload after renewal). Port 80 redirects to HTTPS except the ACME challenge path.
3. **Images:** published GHCR images, pinned (`ghcr.io/mosherw/sync-system-server`, `ghcr.io/mosherw/sync-system-reader`); no build on the host.
4. **Storage:** in-memory, one sync-server instance, no Redis.

## User stories
- As an operator, I want one compose file that runs the server, the reader, nginx and certbot on a single host, so that I can publish the system on my domain with one command.
- As an operator, I want certificates issued and renewed automatically, so that HTTPS (needed by the reader) never lapses without my attention.
- As an operator, I want secrets and my domain/email supplied from outside git, so that no dev key or secret reaches production.
- As a reader user, I want to open `https://<domain>/` and have group sync work over `wss://<domain>/ws` on the same origin, so that no extra setup or CORS is needed.
- As an operator, I want first-run and day-two operation documented, so that I can bootstrap the certificate, upgrade, and troubleshoot.

## Acceptance criteria
- [ ] A production compose file (name decided by the architect, not `compose.yaml`) starts nginx, certbot, sync-server and reader with `docker compose up -d`, with no build step.
- [ ] Server and reader images are the GHCR images above, pinned to a version tag or digest; no `build:` keys.
- [ ] Only nginx publishes host ports (80 and 443). Server and reader publish none and are reachable only on the internal compose network.
- [ ] `https://<domain>/` serves the reader; `wss://<domain>/ws` reaches the sync server (WebSocket upgrade works, read timeout above the server's 30 s heartbeat, e.g. 120 s).
- [ ] Any sync-server path other than `/ws` is not reachable from the internet unless the plan explicitly allows it; `/health` and `/ready` are not exposed publicly by default.
- [ ] Port 80 returns a redirect to HTTPS for every path except `/.well-known/acme-challenge/`, which is served for HTTP-01.
- [ ] A documented first-run procedure obtains the first certificate (nginx must be able to start before a certificate exists, or a bootstrap step is provided) and ends with a working HTTPS site.
- [ ] certbot renews automatically, and nginx reloads on renewal without restarting the stack; the docs say how to verify renewal (e.g. dry run).
- [ ] Domain and ACME email are operator-supplied variables (compose `${VAR:?message}` or env file); the compose fails fast with a clear message when missing. Neither value is committed.
- [ ] Real secrets (`TOKEN_SECRET`, apps/API keys, reader sync API key) come from files or env outside git (using `TOKEN_SECRET_FILE` where supported); no dev secret or dev key from `compose.yaml` or `config/apps.dev.json` is present in the production files; the server runs with production mode and refuses dev keys.
- [ ] An example env file (placeholders only) is committed; real env/secret files and cert material are gitignored/outside the repo, and cert/ACME state lives in named volumes.
- [ ] Reader is configured with `READER_SYNC_URL=wss://<domain>/ws` and its API key from the operator's secrets; it is documented that the key is public in a browser app (limits come from the apps file).
- [ ] Hardening follows the dev nginx pattern where applicable: images pinned (nginx by digest), `read_only`, `cap_drop: ALL`, `no-new-privileges`, healthchecks, restart policy, memory limits; nginx sends HSTS and standard security headers and disables `server_tokens`.
- [ ] Per-IP connection/request rate limiting is applied at nginx for `/ws` (and the reader), per the operator guide's "Deployment security" guidance.
- [ ] Docs (operator guide section and/or linked doc) cover: prerequisites (DNS A/AAAA record, ports 80/443 open), configuration variables, first-run, upgrade (bump pinned tags), renewal check, logs, backup note (in-memory: restart drops groups), and a warning that this is single instance, not HA.
- [ ] `docker compose config` validates for the new file with example env values, and a smoke check (script or documented steps) verifies HTTPS redirect, reader response and a WebSocket handshake through nginx. CI/repo checks still pass.
- [ ] README/operator guide cross-link the production compose and state that the dev compose files must not be exposed to the internet.

## Out of scope
- Redis, multiple server instances, load balancing, high availability.
- Building images on the host, changing image contents, or changing release workflows.
- Separate domains/subdomains, wildcard certificates, DNS-01 challenges.
- Kubernetes, Swarm, or other orchestrators; managed cloud load balancers.
- A WAF, CDN, or DDoS protection beyond nginx per-IP limits.
- Changes to the server or reader application code (unless the architect finds a blocker, which returns to Gate 2).

## Open questions
1. Per-IP rate-limit values at nginx (connections per IP to `/ws`, new connections per second, reader request rate)? Proposal: the architect picks conservative defaults, overridable via env.
2. Should `/health` (or `/ready`) be reachable publicly for external uptime monitors, or only from inside the host/network? Default in these criteria: not public.
3. Does the reader need a path prefix or the `/ws` same-origin address to be configured at runtime (`READER_SYNC_URL`) or at image build time? The architect must verify against the published reader image.
4. Which pinned versions to start with (latest released 1.1.0 server; reader-v1.0.0)? Architect to confirm the tags that exist in GHCR.
5. Should IPv6 (AAAA) be listened on by default?
