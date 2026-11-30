# Security review (plan): #60 harden the Swarm deployment guidance

Mode: plan. Reviewed: [`spec.md`](spec.md), [`architecture.md`](architecture.md),
and the current Swarm parts of `docs/operator-guide.md` ("Passing secrets to
the container" Swarm bullets, the "drop the `ports:`" bullet, the
"Deployment security" nginx example), plus `compose.yaml`,
`compose.multi.yaml` and the "Storage (Redis)" section for consistency.

**Verdict: PASS** (critical 0, high 0, medium 3, low 7). The plan's guidance
is correct and closes A5 and N1; the findings below are gaps in wording and
completeness, cheap enough that the ones marked "required" go into the
implementation.

## Assets and trust boundaries

- Assets: the token secret and previous secret, the Redis URL (password),
  session tokens and messages in proxy-to-server traffic, group state in
  server-to-Redis traffic, the server version on `/health` and `/ready`.
- Boundaries: client to proxy (TLS, public); proxy to `sync-server` and
  `sync-server` to Redis over the Swarm overlay (between nodes: the
  physical network); Swarm's own node-to-node ports (2377, 7946, 4789);
  inside the container (secret file permissions).

## Threats (STRIDE, brief)

| Threat | Who / how | Plan control |
|---|---|---|
| Information disclosure | Someone on the network between nodes reads tokens, messages or the Redis password in VXLAN traffic | Encrypted overlay or one-node placement (4.3) |
| Tampering / spoofing | Someone who can reach UDP 4789 on a node injects VXLAN frames into an unencrypted overlay | Not covered (M1) |
| Elevation (access control) | Any client reaches `/health` and `/ready` because the mesh makes every client 10.0.0.x | `mode: host` + exact allow-list (4.2, 4.4) |
| Denial of service | Under the mesh all clients share one `limit_conn perip` bucket (20 connections in total) | `mode: host` (4.2) |
| Information disclosure | Another uid in the container reads a 0444 secret | Long syntax uid/gid 1000, mode 0400 (4.1) |
| Elevation | A node that sets its own labels attracts the proxy, server or Redis task and its secrets | `node.labels` used; not stated (L3) |

## Checks of the plan's claims

- **Secret long syntax (4.1):** correct; spike shows `-r-------- 1000 1000`.
  Swarm secrets are only sent to nodes running a task that uses them and
  sit on a tmpfs, so the remaining exposure is in-container, now limited to
  uid 1000. Applies to `sync_token_secret` and the rotation secret, but the
  plan skips the Redis URL secret (L1).
- **`mode: host` (4.2):** correct for the proxy (it terminates TLS, so
  listening on every interface is intended) and correctly rejected for
  `sync-server`. The spike verified the real client address and the
  `0.0.0.0`/`[::]` listener; it did not verify "opens only on the nodes
  that run a proxy task" (L5).
- **Overlay encryption (4.3):** correct for the data plane of the network
  it is set on; ESP (IP protocol 50) observed, marker absent. Missing: that
  the control plane is already encrypted, that Swarm's ports must stay
  between nodes, that the option only takes effect on network creation,
  and how it relates to the guide's existing `rediss://` advice (M1-M3).
- **nginx "Under Swarm" (4.4):** correct: never allow `10.0.0.0/24` or
  `10.0.0.0/8`, exact addresses only, mesh means enforce at an outer load
  balancer. The "mesh does SNAT at layer 4, no header to trust" rejection
  is right.
- **Version fix:** replacing the unverified "Docker 29.10" with 29.2.0 is
  right; keep every "verified" claim tied to the engineer's recorded run.

## Findings

| # | Severity | Location | Issue (attack scenario) | Fix |
|---|---|---|---|---|
| M1 | Medium | architecture.md 4.3 | The plan says "allow ESP between the nodes" but not that Swarm's own ports must be closed to everyone else. With UDP 4789 reachable from an untrusted network, an attacker can inject VXLAN frames into unencrypted overlays (Docker's docs warn against exposing it), reaching Redis or `sync-server` blind. | One sentence: allow TCP 2377 (managers), TCP/UDP 7946, UDP 4789 and ESP (IP protocol 50) **only between the Swarm nodes**, never from the internet. **Required.** |
| M2 | Medium | architecture.md 4.3 | An operator adds `driver_opts: encrypted` to an existing stack and redeploys; network options are set when the network is created, so the running network may stay unencrypted while the operator believes it is encrypted. | Tell operators to confirm after deploy with `docker network inspect <stack>_default --format '{{json .Options}}'` (expect `"encrypted":"true"`), and that an existing unencrypted network must be removed and recreated (e.g. `docker stack rm`, then deploy). The engineer checks the redeploy behaviour in the run or words it as "if the option is missing, recreate the network". **Required.** |
| M3 | Medium | architecture.md 4.3 vs guide "Storage (Redis)" (~433) | 4.3 says the encrypted overlay protects server-to-Redis traffic; the guide says "a password, a private network and `rediss://` beyond one machine". Read together, an operator may drop `rediss://` for a Redis that is not on the encrypted stack network (managed Redis, another network, `external: true` network without the option). Also "not encrypted by default" without qualification can be read as covering Swarm management traffic, which is already encrypted. | Say: the option encrypts that one network's data traffic between nodes; Swarm's management (control-plane) traffic is already encrypted by Docker; it covers Redis only when Redis runs as a service on that network; for any other Redis keep `rediss://`. **Required.** |
| L1 | Low | architecture.md 4.1; guide `REDIS_URL_FILE` bullet (~975) | Under Swarm the Redis URL secret would get the default root 0444 mount unless the long syntax is applied to it too, which AC5 rules out ("never world-readable"). | In the `REDIS_URL_FILE` bullet (or the Swarm bullet), say the Swarm secret uses the same `uid`, `gid` and `mode`, and create it from the file (`docker secret create sync_redis_url /etc/sync-server/redis_url`), never from `echo` or a command-line argument. **Required** (AC5). Keep the hunk within that bullet's Swarm sentence. |
| L2 | Low | architecture.md 4.2 | `mode: host` ports, like all Docker-published ports, are inserted ahead of host firewall rules (ufw/firewalld INPUT), so an operator who limits 443 to their load balancer with ufw is not actually limited. | One clause: to restrict the published port, use the cloud security group or the `DOCKER-USER` chain, not ufw/firewalld INPUT rules. Advisory. |
| L3 | Low | architecture.md 4.2, 4.3 Option 2 | Placement must use manager-set `node.labels`; `engine.labels` are set by the node itself, so a compromised or newly joined node could attract the proxy, server or Redis task and the secrets mounted into it. The snippet already uses `node.labels`. | Add "(`node.labels`, set by a manager, not `engine.labels`)". Advisory. |
| L4 | Low | architecture.md 4.2 snippet | `nginx:1.27-alpine` on target 443 runs its master as root and is an older line than the repo's `compose.multi.yaml` proxy (`nginxinc/nginx-unprivileged:1.30.6-alpine@sha256:...`, uid 101, port 8080). Copy-paste gives operators a root proxy on an unpinned tag. | Use the same unprivileged image (pinned by digest, or the comment "pin a version and digest") with an unprivileged `target` (e.g. 8443) and `published: 443`. Advisory. |
| L5 | Low | architecture.md 3 and 4.2/4.3 "(verified)" | Two statements are not in the spike table: `mode: host` opens the port only on nodes running a proxy task, and "no VXLAN or ESP for a same-node request". Claiming them as verified without the run would overstate. | Engineer adds `ss -ltn` on node2 (no listener on the host-mode port) to section 6, records it and the same-node capture in `swarm-verification.md`; anything not reproduced is worded "per Docker's documentation". Windows nodes, IPsec CPU cost and real firewalls stay in "Not verified". **Required** (AC3). |
| L6 | Low | architecture.md 4.4 | With `mode: host` behind an outer L4/L7 load balancer, nginx sees the balancer's address, not the client's, and the same collapse of `limit_conn perip` (all clients share 20 connections: a self-inflicted DoS) and of the allow-list returns. | One clause: if an outer load balancer sits in front, nginx sees its address; use PROXY protocol or `real_ip` from that balancer only (`set_real_ip_from` its exact address). Advisory. |
| L7 | Low | architecture.md 4.1 snippet | YAML `mode: 0400` is octal (verified); an operator who copies "mode 400" from the chmod bullets writes `mode: 400`, which is decimal 400 = `0620` (owner rw, group w). Not world-readable, but not what was intended. | Keep the leading `0` and add "check with `ls -ln /run/secrets/` in the task: `-r-------- 1000 1000`". Advisory. |

No critical or high findings: this is docs only, the plan removes two
existing weaknesses (0444 secret mount, misleading allow-list under the
mesh) and introduces no new exposure.

## Required controls (part of the plan)

1. Swarm secrets in the guide (token, previous token, Redis URL) all use
   long syntax `uid: '1000'`, `gid: '1000'`, `mode: 0400`; no text tells
   operators the default 0444 mount is fine; never root, never
   world-readable (AC5, L1).
2. Redis URL Swarm secret created from the 400 file, no password on a
   command line (L1).
3. `sync-server` and Redis keep no `ports:` under Swarm; only the proxy is
   published, with `mode: host`, one task per node (placement on
   `node.labels` or `deploy.mode: global`).
4. Overlay bullet states: what is encrypted (that network's data traffic
   between nodes; control plane already encrypted), what is not (`ingress`,
   networks without the option, Redis outside the stack: keep
   `rediss://`), and how to confirm it (`docker network inspect`;
   recreate an existing network) (M2, M3).
5. Swarm node ports (2377/tcp, 7946/tcp+udp, 4789/udp, ESP) open only
   between nodes (M1).
6. nginx "Under Swarm": never `10.0.0.0/24` or `10.0.0.0/8`; exact
   monitoring/LB addresses; under the mesh, enforce limits at an outer LB.
7. Every "checked with Docker 29.2.0" / "verified" claim has a matching
   command and output in `swarm-verification.md`; unverified items worded
   conservatively (L5). The record contains no secret value (the stand-in
   `s1` secret content must not be printed).
8. New code blocks contain no secret value, no `-e`/`--env` secret, and no
   `TOKEN_SECRET:` line (hygiene test stays green).

## What I will check in code mode

- Diff limited to the Swarm bullets, the `REDIS_URL_FILE` Swarm sentence,
  the nginx example and `docs/issues/60/`; no product, test, CI or roadmap
  file touched.
- Each required control above, line by line in the guide.
- `swarm-verification.md`: versions named, commands and outputs for each
  claim, cleanup recorded, no secret values, no real hostnames or IPs
  beyond the throwaway dind ones.
- YAML snippets: `mode: 0400` octal, quoted uid/gid, `mode: host` only on
  the proxy, `node.labels` placement, pinned proxy image.
- gitleaks on the PR commits, semgrep on changed files if installed,
  `npm audit --audit-level=high`.
