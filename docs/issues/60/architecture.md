# Architecture: harden the Swarm deployment guidance (#60)

Spec: [`spec.md`](spec.md). Path: fast. Branch: `docs/60-swarm-hardening`.
Change type: docs only. No product code, no tests changed.

## 1. Repo layout

- Layout: **monorepo** (pnpm workspaces, no submodules, no turbo/nx).
- Touched: `docs/operator-guide.md` (Swarm parts only) and
  `docs/issues/60/` (new `swarm-verification.md`, `STATE.md`). No package
  code; no linked issue in another repo.
- Checks (local, CI paused per #54): `pnpm lint` (ESLint, Prettier incl.
  Markdown, `check-links.ts`) and `pnpm test`. Known pre-existing red on
  main: the release-files L11 test until PR #104 merges; report it, don't
  fix it.
- Do **not** touch `apps/sync-server/test/repo-hygiene.test.ts` (#59, #56),
  `.github/workflows/ci.yml`, or `docs/roadmap.md`. Outside the Swarm
  bullets and the nginx example, leave the guide alone (#59 may edit it).

## 2. Decisions

Decisions: none open. Nothing needs an ADR: this documents how Docker
behaves; it doesn't pick a stack. Docker's own options are described, with
one recommended default (below).

## 3. Feasibility spike (done by the architect, cleaned up)

A two-node Swarm of `docker:29.2.0-dind` containers (Docker 29.2.0 engine
and CLI, host Docker Desktop 29.2.0, kernel 6.12 linuxkit) works on this
Windows host, including encrypted overlays. Results, to be reproduced and
recorded by the engineer (section 6):

| Claim | Spike result |
|---|---|
| `driver_opts: { encrypted: "true" }` on the stack's default network is accepted by `docker stack deploy` | `docker network inspect t_default` → `"encrypted":"true"` |
| Encrypted overlay: cross-node traffic is ESP, payload not visible | capture on node eth0: `esp=11 vxlan=0 marker=0` |
| Unencrypted overlay (control): payload in clear | `esp=0 vxlan=50 marker=4` |
| Routing mesh (`mode: ingress`) hides the client address | nginx `$remote_addr` = `10.0.0.2` (ingress network) |
| `mode: host` shows the real client address | nginx `$remote_addr` = `172.19.0.3` = client's IP |
| `mode: host` listens on every interface | `ss -ltn`: `0.0.0.0:8082` and `[::]:8082` (docker-proxy) |
| `host_ip` rejected by `docker stack deploy` | `services.web.ports.0 Additional property host_ip is not allowed` (29.2.0) |
| Swarm secret long syntax `uid: '1000'`, `gid: '1000'`, `mode: 0400` | `-r-------- 1 1000 1000 ... /run/secrets/s1` |

Also found: the current guide says "checked with Docker 29.10" in the
"drop the `ports:`" bullet. No such release was checked here; the spike
confirms the same behaviour on **29.2.0**, so the guide names 29.2.0.

Not verified locally (phrase conservatively, attribute to Docker's docs):
encrypted overlays on Windows nodes (Docker documents them as unsupported),
the CPU/throughput cost of IPsec, and firewalls between real hosts (the
spike shows the traffic is IP protocol 50 (ESP), so "allow ESP between the
nodes" follows from it; no firewall was tested).

## 4. Approach

Edit only these parts of `docs/operator-guide.md`:

### 4.1 "Passing secrets to the container", Swarm secret bullet (now ~957-962)

Keep `docker secret create` and "never fall back to `environment:`". Replace
"is mounted root-owned with mode 0444 ..., which the `node` user can read as
is" with: by default Swarm mounts it root-owned with mode 0444 (every user
in the container can read it); use the long syntax so only uid 1000 can:

```yaml
services:
  sync-server:
    environment:
      TOKEN_SECRET_FILE: /run/secrets/sync_token_secret
    secrets:
      - source: sync_token_secret
        target: sync_token_secret
        uid: '1000'
        gid: '1000'
        mode: 0400
secrets:
  sync_token_secret:
    external: true
```

The engineer confirms the default (0444, uid 0) in the same run before
writing that sentence; if it differs, write what was observed. The
rotation bullet (`sync_token_secret_previous`) gets "with the same
`uid`, `gid` and `mode`". The compose (non-Swarm) bullet stays as it is
(its "long syntax applies only in Swarm" sentence is now backed by this
example).

### 4.2 "Drop the `ports:` entry" bullet (now ~963-970)

- Fix the version: "(checked with Docker 29.2.0)".
- Keep: drop `ports:` on `sync-server`; run nginx as a service on the
  stack network; `proxy_pass http://sync-server:8080`.
- Add (N1): publish the **proxy's** port with long syntax `mode: host`, not
  the default routing mesh. Through the mesh, nginx sees the ingress
  network's address (10.0.0.x) for every client, so `allow 10.0.0.0/8`
  admits everyone and `limit_conn perip` counts all clients as one. With
  `mode: host` the port opens only on the nodes that run a proxy task:
  pin the proxy (`deploy.placement.constraints`, e.g. a node label) or use
  `deploy.mode: global`, point DNS or the load balancer at those nodes; one
  proxy task per node per port. Snippet:

```yaml
  proxy:
    image: nginx:1.27-alpine # pin a version
    ports:
      - target: 443
        published: 443
        protocol: tcp
        mode: host
    deploy:
      placement:
        constraints: [node.labels.sync-proxy == true]
```

### 4.3 New bullet after 4.2: overlay encryption (A5)

- On a multi-node Swarm, overlay traffic between nodes is not encrypted by
  default: proxy-to-server traffic (tokens, messages) and server-to-Redis
  traffic (the Redis password, group state) cross the network as plain
  HTTP, WebSocket and RESP.
- Option 1 (recommended default): encrypt the stack network:

```yaml
networks:
  default:
    driver: overlay
    driver_opts:
      encrypted: 'true'
```

- Caveats, phrased conservatively: the nodes must let IPsec ESP (IP
  protocol 50) through to each other (verified: the traffic is ESP); it
  costs some CPU; Docker's documentation says encrypted overlays are not
  supported on Windows nodes. Only traffic between nodes is encrypted; it
  covers the network it is set on, not the routing mesh's `ingress`
  network (one more reason for `mode: host`, and client traffic is TLS
  anyway).
- Option 2: keep the proxy, `sync-server` and Redis on **one** node with
  the same placement constraint; traffic then never leaves that host
  (verified: no VXLAN or ESP packets on the node's interface for a
  same-node request). Single-node Swarms need neither.

### 4.4 Nginx example in "Deployment security" (now ~1156-1191)

Keep the example as is for non-Swarm use (the `10.0.0.0/8`,
`limit_conn perip 20` and `127.0.0.1:8080` lines are unchanged, so no
other deployment changes). Add one comment line above the first
`allow 10.0.0.0/8`: `# Allow only your load balancer's or monitoring's
addresses (Swarm: see below).` Then one short paragraph after the code
block, "Under Swarm": `proxy_pass http://sync-server:8080;`; publish with
`mode: host` (link to the bullet in 4.2, anchor
`#passing-secrets-to-the-container`); then `$remote_addr` is the client's
address and `limit_conn perip` works; replace `10.0.0.0/8` with the exact
monitoring or load balancer addresses, and never allow the `ingress`
subnet (`10.0.0.0/24` by default) or Swarm's default address pool
`10.0.0.0/8`, which also holds every overlay network. If you must keep the
routing mesh, the allow-list and per-IP limits don't work at this proxy:
enforce them at an outer load balancer that sees client addresses.

### Rejected

- Rewriting the nginx example for Swarm only: breaks the non-Swarm path
  and widens the diff next to #59.
- Recommending `mode: host` on `sync-server` itself: it listens on every
  interface (verified) and would expose plain HTTP.
- PROXY protocol / `X-Forwarded-For` through the mesh: the mesh does
  SNAT at layer 4, there is no header to trust; out of scope.

## 5. Constraints kept

- The #51 strings stay in "Token secret" … "Timers": `--env-file`,
  `docker inspect`, `600`, `TOKEN_SECRET_FILE`, `/run/secrets/` (none are
  in the edited bullets except `/run/secrets/`, which the new snippet also
  uses).
- New code blocks hold no secret value and no `-e`/`--env` secret (the
  hygiene test scans every block): only `TOKEN_SECRET_FILE: /run/secrets/...`
  and `external: true`.
- Secret files: uid 1000, mode 400/0400, never world-readable or root,
  in compose and Swarm alike.
- Docker impact: none (no Dockerfile or compose file in the repo changes).
- Changeset: none (docs only; no package is released by this change).
- Docs impact: `docs/operator-guide.md` (Swarm bullets, nginx example)
  and `docs/issues/60/swarm-verification.md`.

## 6. Verification run (AC3), for the engineer

Run in Git Bash on the Windows host. Use the prefix `a60v-` for every
resource so cleanup is exact; don't touch other containers (parallel
sessions have running ones). `docker cp` needs the Windows path; set
`MSYS_NO_PATHCONV=1` only for `docker exec` commands with container
paths (it breaks `docker cp` from Windows paths).

1. Nodes (record `docker version` of host and nodes):
   ```sh
   docker network create a60v-net
   for n in 1 2; do docker run -d --privileged --name a60v-node$n \
     --hostname a60v-node$n --network a60v-net -e DOCKER_TLS_CERTDIR= \
     docker:29.2.0-dind; done
   # node1 IP from `ip -4 -o addr show eth0`; then:
   docker exec a60v-node1 docker swarm init --advertise-addr <IP1>
   docker exec a60v-node2 docker swarm join --token <worker-token> <IP1>:2377
   docker exec a60v-node1 docker node ls
   docker exec a60v-node1 apk add -q tcpdump iproute2
   ```
2. Stack `t` (encrypted default network, `backend` nginx on node2,
   `proxy` nginx on node1 with two ports: 8081 `mode: ingress`, 8082
   `mode: host`, a `configs:` nginx.conf with
   `location / { return 200 "$remote_addr\n"; }` and
   `location = /health { allow 10.0.0.0/8; deny all; return 200 "ok\n"; }`,
   and secret `s1` via long syntax uid/gid 1000, mode 0400). A stand-in
   nginx is enough: the claims are about Docker networking, not the
   server. Also a service `plainsecret` with the short syntax `- s1` to
   observe the default mode/owner.
3. Proofs, each with the command and its output in the record:
   - A5 on: `docker network inspect t_default --format '{{json .Options}}'`
     shows `"encrypted":"true"`; `ip xfrm state` has `proto esp` entries;
     a 15 s `tcpdump -i eth0 -w ... "esp or udp port 4789"` on node1 while
     the proxy task runs `wget http://backend/?marker=PLAINTEXTMARKER60`
     three times → ESP packets > 0, marker count 0.
   - A5 control: stack `u` without `driver_opts`, same test → VXLAN
     packets > 0, marker count > 0.
   - Same-node option: a backend pinned to node1, same capture → no
     VXLAN/ESP packets for the request.
   - N1: from node2 and from a third container on `a60v-net`
     (`a60v-client`, `docker:29.2.0-dind` image's `wget` or alpine), fetch
     `http://<IP1>:8081/` and `:8082/` → 8081 returns a `10.0.0.x` address
     for both clients (same one), 8082 returns each client's own IP;
     `/health` on 8081 → 200 (allow-list admits everyone), on 8082 → 403.
   - `ss -ltnp` on node1 shows the host-mode port on `0.0.0.0`/`[::]`.
   - `host_ip` in long syntax → the stack deploy error text.
   - `ls -ln /run/secrets/` in the proxy task (long syntax: `1000 1000`,
     `-r--------`) and in `plainsecret` (default).
4. Record in `docs/issues/60/swarm-verification.md`: date, Docker versions
   (host, node engine and CLI), the stack files used, each command and its
   trimmed output, and a "Not verified locally" list (Windows nodes, CPU
   cost, real firewalls). Run Prettier on it. The PR body names
   Docker 29.2.0; the guide says "checked with Docker 29.2.0" where it
   states a verified behaviour.
5. Cleanup (record that it was done):
   ```sh
   docker rm -f -v a60v-node1 a60v-node2 a60v-client
   docker network rm a60v-net
   docker ps -a --filter name=a60v- ; docker network ls --filter name=a60v-
   ```
   The `-v` removes the dind nodes' anonymous `/var/lib/docker` volumes
   (all Swarm state, stacks, secrets and inner images go with them). Keep
   the `docker:29.2.0-dind` image unless you pulled other images; remove
   any you pulled only for this run. Never run `docker volume prune` or
   `docker system prune` (other sessions' volumes).

## 7. Risks / edge cases

- Overstating encryption: say what it covers (that network, between
  nodes) and what was not tested.
- `mode: host` + replicas: two proxy tasks on one node conflict on the
  port; the guide says one per node (placement or `global`).
- The hygiene test's code-block guards: run `pnpm test` after every guide
  chunk; a YAML line like `TOKEN_SECRET: ...` would fail it.
- Parallel #59 edits to the guide: keep hunks inside the Swarm bullets and
  the nginx block; if `main` moves, merge (no rebase of pushed commits).

## 8. Security-sensitive areas

Security-sensitive: yes
- Secrets guidance: Swarm secret ownership and mode (`uid`/`gid`/`mode`),
  `/run/secrets/` (operator-guide "Passing secrets to the container").
- Network exposure: plaintext overlay traffic carrying tokens and the
  Redis password; published ports bypassing TLS; the `/health` and
  `/ready` allow-list and per-IP limits (operator-guide "Deployment
  security" nginx example).
No code, endpoint, dependency or schema change.

## 9. Implementer model

Implementer model: opus
Reason: security-sensitive guidance plus a hands-on multi-node Swarm
verification whose results must be read and worded carefully.

## 10. Test plan (AC mapping)

| AC | Check |
|---|---|
| AC1 overlay encryption or same-node | 4.3 text; section 6 A5 on/control/same-node captures |
| AC2 real client addresses | 4.2 and 4.4 text; section 6 N1 outputs |
| AC3 checked in multi-node Swarm, version named | `swarm-verification.md`; "29.2.0" in guide and PR body |
| AC4 lint + tests | `pnpm lint` and `pnpm test` (L11 red is pre-existing) |
| AC5 secret files uid 1000, 400 | 4.1 snippet; section 6 `ls -ln` output |
| AC6 #51 strings | existing `repo-hygiene.test.ts` (#51 test) passes; `grep` the five strings |

## 11. Implementation chunks

1. `docs(issues): record swarm verification for #60`
   (`docs/issues/60/swarm-verification.md`)
2. `docs(operator-guide): set swarm secret owner and mode`
   (4.1, incl. the rotation bullet)
3. `docs(operator-guide): publish the swarm proxy port in host mode` (4.2)
4. `docs(operator-guide): encrypt the swarm overlay network` (4.3)
5. `docs(operator-guide): explain client addresses under swarm in nginx example`
   (4.4, plus `STATE.md`)
