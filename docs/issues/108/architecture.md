# Architecture: #108 check that sync-release runs the pinned BuildKit before the GHCR push

Path: fast. Spec: [spec.md](spec.md).

## Repo layout
- Layout: `single`-style pnpm monorepo, no submodules (`git submodule status` is empty).
- Touched: `RELEASING.md` (root) and `apps/sync-server/test/release-files.test.ts`.
- Checks: `pnpm --filter @mosherw/sync-system-server test` (or
  `cd apps/sync-server && npx vitest run test/release-files.test.ts`), root
  `pnpm lint` (per-workspace lint from #91, prettier, link check), `pnpm typecheck`.

## Decisions
Decisions: none open (no ADR; the next free number would be 0028).

## Approach
Add one check to **both** push blocks (step 6 "Then push." block and R4), right
after the existing `docker buildx inspect sync-release || { ... }` line and
before the first `read -rs -p 'GHCR ...'` token prompt:

```sh
  # the builder's container must run the pinned BuildKit (the same reference as every buildx create line)
  BK='moby/buildkit:v0.35.1@sha256:baf6138eb8c37644800c7c913fba051e840ebb9ba13eaf92d92ef9a1712d0b4c'
  DOCKER_CONFIG="$HOST_CFG" docker buildx inspect --bootstrap sync-release >/dev/null || { echo 'cannot start sync-release: run docker buildx rm sync-release and create the pinned builder again (step 6)'; exit 1; }
  RUN="$(DOCKER_CONFIG="$HOST_CFG" docker inspect -f '{{.Config.Image}}' buildx_buildkit_sync-release0 | tr -d '\r')" || RUN=''
  [ "$RUN" = "$BK" ] || { echo "sync-release runs [$RUN], not the pinned BuildKit: run docker buildx rm sync-release and create the pinned builder again (step 6)"; exit 1; }
```

The engineer may adjust wording, but must keep: the literal `BK='moby/buildkit:...'`
line, the `--bootstrap`, the `docker inspect -f '{{.Config.Image}}' buildx_buildkit_sync-release0`
read, an exact string comparison against `"$BK"`, fail-closed `exit 1` with a
message naming `docker buildx rm sync-release` and recreating the pinned builder,
and the order inspect → check → first token prompt.

### Why the running container's `.Config.Image`
- It is what actually runs: buildx reuses the container `buildx_buildkit_<builder>0`,
  and `.Config.Image` is the reference that container was created from. With a
  `@sha256:` reference Docker resolves the image by digest, so a matching string
  means the pinned content. It is a stable `docker inspect` template field, and it
  is the same manual check step 6 already documents (#82, C3), so the prose and
  the block agree.
- `--bootstrap` first: `docker buildx create` without `--bootstrap` makes no
  container yet, so a freshly created pinned builder would otherwise fail
  (false negative). Bootstrapping before the logins sends no credentials.
- Exact equality (not substring, not tag only) fails closed on: an unpinned
  builder (`moby/buildkit:buildx-stable-1`), a pinned but older reference, a
  missing container, a stopped/unknown engine (empty `RUN`).
- `DOCKER_CONFIG="$HOST_CFG"` per command: by this point the block has switched
  to the temporary config, which has only `contexts/meta` and no `currentContext`.
  The plain `docker` CLI would then talk to the default engine, not necessarily
  the one the builder was created on. The host config is the user's normal Docker
  config in which the builder was created (step 6 prose), so `docker inspect`
  targets the same engine. No login has happened yet, so the host config carries
  nothing new. `HOST_CFG` is already `cygpath -m`-converted for Git Bash; the
  block already exports `MSYS_NO_PATHCONV=1`; `tr -d '\r'` guards against a CR
  from Windows tools.

### Alternatives rejected
- **Parse `docker buildx inspect` output** (`Driver Options: image="..."` or
  `BuildKit version: v0.35.1`): the driver option is buildx's stored config, not
  the running container, and its quoting/format changes across buildx versions;
  the version line has no digest. Brittle and weaker.
- **Compare `.Image` (local image ID)**: would need the digest-to-ID mapping and
  breaks across platforms; the reference string with a digest already pins content.
- **Run the check before `export DOCKER_CONFIG="$CFG"`** (no env prefix): works,
  but splits the builder checks across the block and breaks the existing test's
  "trap before inspect" ordering; keeping both builder checks adjacent reads better.
- **Target the builder's exact endpoint** (`docker --context <endpoint>` from
  `buildx inspect`): more parsing for an edge case (builder created on a context
  that is no longer current). That case fails closed already (no such container
  on the current engine), and the message says how to recover.

## Files to modify
- `RELEASING.md`
  - Step 6 push block (~line 612): add the `BK=`, bootstrap, `RUN=` and compare lines after the existing inspect line.
  - R4 push block (~line 926): the same lines, identical text.
  - Step 6 prose (~lines 545-556): say the block bootstraps the builder and stops before the first token prompt unless `buildx_buildkit_sync-release0` runs the pinned reference; keep every sentence the current test pins (`docker buildx rm sync-release`, `docker buildx inspect --bootstrap sync-release`, the `docker inspect -f` line, "must print the pinned reference", "The push runs on the `sync-release` builder", "the push never uses it").
  - R3/R4 prose (~line 877 and the R4 "Then push." paragraph): one sentence that R4 checks the builder's image as step 6 does.
  - Bump note (~line 106): "Replace the reference in every `docker buildx create` line **and the `BK=` line of both push blocks**" (keep the pinned phrase `every \`docker buildx create\` line`).
- `apps/sync-server/test/release-files.test.ts`, in `describe('the pinned BuildKit builder ...')`:
  - Extend the `it.each` over `6. The server image` / `R4. Push the image`: find `BK='moby/buildkit:` line and assert its value equals `pinned` (from the create lines); find the bootstrap line (contains `DOCKER_CONFIG="$HOST_CFG" docker buildx inspect --bootstrap sync-release` and ends `exit 1; }`), the `RUN=` line (contains `DOCKER_CONFIG="$HOST_CFG" docker inspect -f '{{.Config.Image}}' buildx_buildkit_sync-release0`) and the compare line (starts `[ "$RUN" = "$BK" ] ||`, contains `docker buildx rm sync-release`, ends `exit 1; }`); assert `inspect < BK < bootstrap < RUN < compare < first "read -rs -p 'GHCR" < login`, and `exportCfg < bootstrap` (so the env prefix is what targets the host config).
  - New `it`: the doc has exactly two `BK='moby/buildkit:` lines, both equal to `pinned` (so removing the check from one block, or a differing reference, fails). The existing doc-wide loop already rejects any unpinned `moby/buildkit:` reference.
  - Extend the bump-note `it` with the new "`BK=` line" phrase.
  - Keep every existing assertion (#82, #90, #91, #77) unchanged.

Data model changes: none. Contracts: none.

Docker impact: none (no image or compose change; release runbook only).

Docs impact: `RELEASING.md` (it is the deliverable of chunk 1). No changeset
(release runbook only, no published package changes). `docs/roadmap.md`: not edited.

## Overlap with #122 and #100
- **#122** (L1/L2): tightens the step 6 *check block* guard (~line 510:
  `[ -n "${REL:-}" ] && [ "${IMG:-}" = "$REL/image" ]`), accept `REL` only as
  `$HOME/sync-release-$V` (or a dry-run folder) and refuse symlinked `REL`/`IMG`.
  The step 6 *push block* has the same `REL`/`IMG` guard. This plan does not
  touch those lines, so the two PRs only conflict textually if both edit the
  push block; whichever merges second rebases trivially.
  **Gate 2 option, folding #122 in** would add: a chunk
  `fix(release): refuse a hand-set or symlinked REL/IMG in step 6` (both step 6
  blocks; with a `MODE=dry-run` exception since the dry run uses `mktemp -d`),
  a test chunk pinning both guards before the `rm -rf` (control from #90's
  `expectInSubshell` helper), `Closes #122` in the PR body, and a second scope
  for the security reviews. It roughly doubles the review surface; default is
  to keep it separate.
- **#100**: edits R2 wording (integrity mismatch), not step 6 or R4 code. No
  code overlap; prose-only rebase at most. Kept separate.

## Risks / edge cases
- Builder node name: the check assumes the default node `sync-release0`, which
  is what the documented `docker buildx create` line produces. A hand-made
  builder with another node name fails closed (good).
- Builder created on another Docker context than the current one: `docker
  inspect` finds no container and the check fails closed; the message says to
  recreate. Documented, not engineered around.
- `--bootstrap` pulls the pinned image if missing (anonymous Docker Hub pull,
  before any login); offline hosts fail closed.
- A local attacker able to create a container named `buildx_buildkit_sync-release0`
  already controls the Docker engine; out of scope.
- Under `set -euo pipefail`, the `RUN="$(...)" || RUN=''` form keeps a failing
  `docker inspect` from aborting without the clear message.
- The doc-wide `moby/buildkit:` loop in the test means the new `BK=` value must
  be the full `vX.Y.Z@sha256:<64 hex>` form (it is).

## Security-sensitive areas
Security-sensitive: yes
- Credentialed push path: both GHCR/Docker Hub push blocks in `RELEASING.md`
  (step 6, R4). The check gates the token prompts and logins.
- Config handling: the per-command `DOCKER_CONFIG="$HOST_CFG"` must not leak the
  registry logins into the host config; the logins still go only to the temp
  config (unchanged lines, already pinned by the C5 test).

## Implementer model
Implementer model: opus
Security-sensitive plan on the credentialed push path (and Sonnet is out of quota); small and mechanical otherwise.

## Test plan
CI does not run on PR branches (ADR 0018): run locally before marking the PR ready.
- AC1 (both blocks stop before any token prompt): the new ordering assertions in
  the `it.each` over step 6 and R4. Manual (optional, on the host): with an
  unpinned builder (`docker buildx create --name sync-release --driver docker-container`)
  run each block with dummy `M`/`V`/`REL`/`IMG` set; it must stop with the
  "create the pinned builder again" message before any prompt. With the pinned
  builder it reaches the first prompt (Ctrl-C there).
- AC2 (reference identical to create lines and bump note): new `it` requiring two
  `BK=` lines equal to `pinned`; the existing bump-note test already requires
  `pinned` in Before you start.
- AC3 (test fails if removed or different): verify by hand once: delete the check
  from R4, then change one digest character in step 6's `BK=`; each makes the test
  fail. Restore.
- Local checks: `cd apps/sync-server && npx vitest run test/release-files.test.ts`,
  `pnpm lint`, `pnpm typecheck`, `pnpm test`.
- Pre-existing failure: "keeps bundles and outputs outside the repo in a fixed
  per-version folder (L11, #81)" **passes** on this branch (base `ddc3085`):
  `release-files.test.ts` 92/92 green on 2026-11-30. Nothing to carry.

## Implementation chunks
1. `fix(release): check the sync-release buildkit image before the token prompts`
   (RELEASING.md: both push blocks, step 6 and R4 prose, bump note)
2. `test(release): pin the buildkit image check in both push blocks`
