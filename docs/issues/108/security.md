# Security review (plan): #108 pinned BuildKit check before the GHCR push

Mode: plan. Reviewed: [spec.md](spec.md), [architecture.md](architecture.md),
`RELEASING.md` step 6 (check and push blocks) and R4 on branch
`fix/108-pinned-buildkit-check` (base `ddc3085`).

**Verdict: PASS** (critical 0, high 0, medium 1, low 4). The plan's check
fails closed in every case I could construct before any token prompt. The
medium finding (a multi-node builder) and two cheap hardening items become
required controls, so the engineer implements them in chunk 1.

## Assets and trust boundaries
- **Registry credentials:** a GHCR classic token (`write:packages`) and a Docker
  Hub token. They're typed into `read -rs` and stored only in the temporary
  `DOCKER_CONFIG`. They reach a BuildKit process only during
  `docker buildx build --push`, through the buildx session auth provider.
- **The published images:** the server and reader images on GHCR and Docker Hub.
- **The BuildKit that builds and pushes them:** the `sync-release` builder's
  container on the host Docker engine.
- **Boundaries:** maintainer shell to Docker engine (local, equivalent to root),
  host config vs temporary config, and buildx store (`BUILDX_CONFIG`) vs the
  running container.

## Threats (STRIDE, brief)
| # | Who / what | Threat |
|---|---|---|
| T1 | Stale state on the maintainer's machine | Tampering / info disclosure: an older, unpinned `sync-release` gets the registry credentials and builds the published image. This is the threat #108 closes. |
| T2 | Builder config that differs from what the check looks at (extra node, other driver, other context) | Spoofing: the check passes on one container while the push runs on another. |
| T3 | Change between the check and the build (TOCTOU) | Tampering: the container is replaced after the check. |
| T4 | Config mix-up from the per-command `DOCKER_CONFIG="$HOST_CFG"` | Info disclosure: logins leak into the host config. |
| T5 | Regressions | The #90 `REL`/`IMG` guards, the #82 token scope checks or the #91 changes are weakened. |

## Analysis of the plan's check

**Fails closed before any token prompt: yes.** Under `set -euo pipefail`:
- The bootstrap line has its own `|| { ...; exit 1; }`. An engine that is down,
  a missing builder or an offline pull all stop the block.
- In `RUN="$(... docker inspect ... | tr -d '\r')" || RUN=''`, a failing
  `docker inspect` (no container) fails the pipeline under `pipefail`, so `RUN`
  is empty and the compare stops the block with the clear message. The
  `|| RUN=''` also keeps `set -e` from aborting silently.
- Exact string equality against the full `tag@sha256` reference rejects:
  `buildx-stable-1`, a tag-only reference, an older pinned digest, an empty
  value, and a stray CR (stripped by `tr`).
- Order: inspect, `BK=`, bootstrap, `RUN=`, compare, then the first
  `read -rs -p 'GHCR`. The test plan pins this order in both blocks.

**Can another container satisfy it?**
- **Extra node:** yes, see M-1. `docker buildx create --append --name sync-release ...`
  adds `sync-release1`, possibly unpinned. The check reads only
  `buildx_buildkit_sync-release0`. A two-platform build can schedule a platform
  on the second node, which then gets the credentials and pushes.
- **Renamed node** (`--node foo`) **or another driver** (`remote`,
  `kubernetes`): the block finds no `buildx_buildkit_sync-release0` and fails
  closed. The exception is a leftover pinned container with that name from an
  earlier builder whose store entry was deleted by hand. M-1's single-node,
  driver and node-name assertion covers this case too.
- **Different context or endpoint:** `docker inspect` uses the host config's
  current context. The build uses the builder's stored endpoint, resolved
  through the copied `contexts/meta`. If the two differ, a false pass needs a
  pinned container with exactly that name on the other engine. That doesn't
  happen in the documented flow, so it is L-3 (advisory).
- **A non-container object named `buildx_buildkit_sync-release0`:**
  `docker inspect` without `--type` also matches images, volumes and networks,
  and images have a `.Config.Image` field. Creating one needs control of the
  engine, but `--type container` removes the ambiguity at no cost (L-1,
  required control C2).
- **A local attacker with engine access:** out of scope. That attacker already
  owns the host, as the plan says.

**TOCTOU.** The credentials reach BuildKit at `docker buildx build`, not at the
prompt. Between the check and the build, the maintainer types two tokens. If the
container is removed in that window (another terminal, or a Docker Desktop
reset), buildx recreates it from the *stored* driver option at build time.
That stored option could differ from the checked container only in the
hand-edited store case above. Realistically this needs the maintainer's own
action during the push: L-2 (advisory).

**Git Bash / Windows:** no issues found. `HOST_CFG` is already `cygpath -m`.
`MSYS_NO_PATHCONV=1` is exported, so `-f '{{.Config.Image}}'` and the container
name pass through unchanged. `BK` is compared only in the shell, never passed
as a path-like argument. `tr -d '\r'` handles CR output. The env prefix inside
`$(...)` is a per-command assignment, so the exported `DOCKER_CONFIG="$CFG"`
used by the logins is not changed.

**Config handling (T4):** both new commands run **before** any login, with a
per-command prefix only. The logins and the `trap` still use the exported
temporary config, unchanged. Nothing new is written to the host config. One
correction to the wording: when `--bootstrap` pulls `moby/buildkit` through the
docker-container driver, the pull may use the host's **existing** Docker Hub
credential, if one is stored. It sends no *new* credential, but "sends no
credentials" in architecture.md is not exactly true (L-4, wording only).

**#90 / #91 / #82 preserved (T5):** yes. The plan doesn't touch the `REL`/`IMG`
guard lines, the clone checks, the `ghp_` / `X-OAuth-Scopes` checks, the `trap`
or the logins, and it keeps every existing test assertion. #91 changed only
lint memory prose and the step 8 `REL` pin, and neither overlaps this change.

## Findings
| # | Severity | Location | Issue / attack scenario | Fix |
|---|---|---|---|---|
| M-1 | Medium | architecture.md "Approach" and "Risks" (node assumption); RELEASING.md step 6 ~L612, R4 ~L926 | The check reads only node 0. If `sync-release` has an appended, unpinned node, or a leftover pinned `buildx_buildkit_sync-release0` sits behind a builder with another driver or node name, the check passes. The multi-platform push can then run on, and send the registry credentials to, the unpinned BuildKit. This breaks AC1 ("stop when `sync-release` does not run the pinned reference"). It needs the maintainer's own prior `--append` or a hand-edited store, so it's not high. | Required control C3: before the token prompt, assert from `docker buildx inspect sync-release` that the builder has exactly one node, named `sync-release0`, with driver `docker-container`. Fail closed with the same "rm and recreate" message. |
| L-1 | Low | architecture.md `RUN=` line | `docker inspect` without `--type` can resolve to a non-container object with the same name. | Required control C2: `docker inspect --type container -f '{{.Config.Image}}' buildx_buildkit_sync-release0`. |
| L-2 | Low | Both push blocks, between the compare and `docker buildx build` | TOCTOU: if the container is replaced while the tokens are typed, buildx recreates it from the stored config at build time. | Advisory: optionally repeat the `RUN=`/compare (without bootstrap) immediately before `docker buildx build`, which is the point where credentials actually reach BuildKit. Keep the pre-prompt check (AC1). |
| L-3 | Low | architecture.md "Alternatives rejected" (endpoint targeting) | `docker inspect` uses the host's current context, while the build uses the builder's stored endpoint. A pinned container with the same name on the other engine could satisfy the check. Not reachable in the documented flow. | Advisory: accept and document in the step 6 prose ("create and push with the same current Docker context"), or target `docker --context <Endpoint>` parsed from `buildx inspect`. |
| L-4 | Low | architecture.md "Why ... `--bootstrap` first"; step 6 prose if repeated there | The wording overstates: the bootstrap pull may use an existing host Docker Hub credential. | Required control C7 (wording only): don't claim "sends no credentials". Say "no new credential; the logins have not happened yet". |

No critical or high findings.

## Required controls (part of the plan)
- **C1:** Implement the plan's check as specified, identically in step 6 and R4:
  the literal `BK='moby/buildkit:v0.35.1@sha256:baf6…0b4c'` (the same as the
  create lines), `docker buildx inspect --bootstrap sync-release` with
  `|| { ...; exit 1; }`, the `RUN=` read with `|| RUN=''`, an exact
  `[ "$RUN" = "$BK" ]` compare with `exit 1` and the "`docker buildx rm
  sync-release` and create the pinned builder again" message. Order: existing
  inspect, then check, then the first `read -rs -p 'GHCR`.
- **C2:** `docker inspect --type container ...` in the `RUN=` read (L-1).
- **C3:** Single-node assertion before the token prompt (M-1), in both blocks,
  for example:
  ```sh
  NODES="$(DOCKER_CONFIG="$HOST_CFG" docker buildx inspect sync-release | tr -d '\r')" || NODES=''
  [ "$(grep -c '^Endpoint:' <<<"$NODES")" = 1 ] \
    && grep -Eq '^Driver: +docker-container$' <<<"$NODES" \
    && grep -Eq '^Name: +sync-release0$' <<<"$NODES" \
    || { echo 'sync-release is not a single docker-container node sync-release0: run docker buildx rm sync-release and create the pinned builder again (step 6)'; exit 1; }
  ```
  Here-strings rather than `printf | grep -q`, so `pipefail` can't fail the
  check spuriously on SIGPIPE. The engineer may use an equivalent form. It
  must fail closed when the output
  is empty or the format is unexpected. Check it once against the real
  `buildx inspect` output on the host.
- **C4:** Use `DOCKER_CONFIG="$HOST_CFG"` only as a per-command prefix on the
  new read-only commands, never `export` or reassign it. The logins, the
  `trap` and `rm -rf "$DOCKER_CONFIG"` stay unchanged and keep using the
  temporary config.
- **C5:** Don't change the #90 `REL`/`IMG` guard lines, the clone checks, the
  #82 token checks or the #91 text. Keep every existing test assertion.
- **C6:** The test pins C2 and C3 in both blocks, in addition to the plan's
  assertions. It fails if `--type container` is dropped, if the node assertion
  is removed, or if any of these lines moves after the first
  `read -rs -p 'GHCR`.
- **C7:** Correct the bootstrap credential wording (L-4) in any prose that
  repeats it.

## Code-mode checks
- C1 to C7 in both blocks, with identical text in step 6 and R4.
- `BK` equals the create lines and the bump note. The test has exactly two
  `BK=` lines.
- No `export DOCKER_CONFIG` or reassignment between the `trap` and the logins.
  No new command between the first login and the build, except an optional
  L-2 re-check.
- No token, `T` or `S` value printed. The error messages print only image
  references.
- `git diff` on RELEASING.md touches only the push blocks, the step 6, R3 and
  R4 prose, and the bump note. The guard lines and the token-check lines are
  byte-identical to `main`.
- gitleaks, semgrep and `npm audit` as usual. No dependency changes are expected.

## #122 if folded in (advisory only)
#122 tightens the step 6 **check block** guard (`[ -n "$REL" ] && [ "$IMG" = "$REL/image" ]`)
to `REL = "$HOME/sync-release-$V"` (or `MODE=dry-run`) and refuses a symlinked
`REL`/`IMG`. Folding it in would add:
- **L1 (hand-set `REL`):** prevents `rm -rf "$REL/image/src"` from deleting an
  unrelated directory (for example `~/image/src` with `REL=$HOME`).
- **L2 (symlinks):** prevents `rm -rf` through a symlink. In the **push
  block**, the same guard would ensure the build context `"$D/src"` is the
  maintainer's own `chmod 700` folder. With a symlinked `IMG` pointing at a
  directory another local user can write to, that user could change files
  between the clean-tree check and `docker buildx build`. The `rev-parse` and
  `status --porcelain --ignored` checks reduce this risk but don't close the
  race. This is the only point where #122 overlaps this PR's threat (what the
  credentialed push builds). It's still low (multi-user Linux/macOS hosts
  only).
- Cost: the dry-run exception (`MODE=dry-run`, `mktemp -d`), test pins before
  the `rm -rf`, and a second scope for both reviews. Keeping it separate is
  fine from a security point of view. There is no ordering dependency with
  #108, only a textual rebase.
