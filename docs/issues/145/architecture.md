# Architecture: #145 fix(release): re-check the builder image right before `docker buildx build`

Path: fast. Spec: [spec.md](spec.md). PR: #156 (draft).
**Stacked on #154** (`fix/146-148-release-test-tidy`), merge bottom-up: #154
first, then #156. The base already has #146's `status --porcelain --ignored`
in R3/R4, which this plan does not touch.

## Repo layout
Single repo with pnpm workspaces, no submodules. Touched: the root
`RELEASING.md` and `apps/sync-server/test/release-files.test.ts`. No script
under `scripts/release/` and no package code changes, so no changeset.
Checks: `pnpm lint` (repo lint, `prettier --check .`, docs link check),
`pnpm typecheck`, and
`pnpm --filter @mosherw/sync-system-server exec vitest run test/release-files.test.ts`.
No Redis or integration suites: nothing they cover changes.

## Decisions
Decisions: none open (no ADR; 0029 stays free). One plan question (Q1, from
the spec) needs a user decision at Gate 2.

### Q1: does the re-check also repeat the single-node assertion (#108 C3)?

| Option | Lines added per block | Checks count (AC6) | For | Against |
|---|---|---|---|---|
| A. `RUN=` read and compare only (L-2 as written) | 2 (+1 comment) | 6 → **8** | Smallest diff; exactly what the #108 review advised | Sees only container `buildx_buildkit_sync-release0`. If the builder gets a second node while the tokens are typed (`docker buildx create --append --name sync-release ...`), the build can send one platform (e.g. `linux/arm64`) to the unchecked node, and its BuildKit gets the credentials. The RUN check still passes |
| **B. Also repeat the `NODES=` read and the single-node assertion (recommended)** | 4 (+1 comment) | 6 → **10** | Re-checks the whole builder state the build uses: one `docker-container` node `sync-release0`, running the pinned BuildKit. Closes the `--append` gap. The extra two lines are byte-identical copies of lines already pinned by #108's tests. `buildx inspect` without `--bootstrap` only reads the builder store: no pull, no start, no network | Two more lines per block; a little beyond L-2's literal advice |

Trade-off in one line: A is the minimum the advisory asked for; B costs two
already-tested lines per block and also covers a builder changed (not only
its container replaced) during the prompts. Neither repeats `--bootstrap`:
the build starts a stopped node itself, and a bootstrap after the logins
could pull with the new temporary credentials.

The rest of this plan is written for **B**; under A, drop the `NODES=` and
single-node lines from the re-check and the count is 8.

## Approach
In both push blocks, between the last `unset T` and
`docker buildx build --builder sync-release ...`, insert one comment line
and a **byte-identical copy** of the pre-prompt check lines (option B: the
`NODES=` read, the single-node assertion, the `RUN=` read, the compare).
The same text in both places means the same failure messages, which already
print only image references and the "run docker buildx rm sync-release and
create the pinned builder again (step 6)" recovery (AC3). Reusing the lines
keeps the #108 "identical checks in both push blocks" test meaningful: the
filter picks up the copies, and R4 still equals step 6 (AC7).

Exact lines to insert, identical in step 6 and R4 (two-space indent, as the
rest of the block), directly after the second `  unset T`:

```sh
  # the logins reach BuildKit only with the build: check the builder again right before it
  NODES="$(DOCKER_CONFIG="$HOST_CFG" docker buildx inspect sync-release | tr -d '\r')" || NODES=''
  [ "$(grep -c '^Endpoint:' <<<"$NODES")" = 1 ] && grep -Eq '^Driver: +docker-container$' <<<"$NODES" && grep -Eq '^Name: +sync-release0$' <<<"$NODES" || { echo 'sync-release is not one docker-container node sync-release0: run docker buildx rm sync-release and create the pinned builder again (step 6)'; exit 1; }
  RUN="$(DOCKER_CONFIG="$HOST_CFG" docker inspect --type container -f '{{.Config.Image}}' buildx_buildkit_sync-release0 | tr -d '\r')" || RUN=''
  [ "$RUN" = "$BK" ] || { echo "sync-release runs [$RUN], not the pinned BuildKit: run docker buildx rm sync-release and create the pinned builder again (step 6)"; exit 1; }
```

(Option A: the comment line plus the last two lines only.)

Why this is safe:
- `DOCKER_CONFIG="$HOST_CFG"` is a per-command prefix inside `$(...)`; the
  exported temporary `DOCKER_CONFIG="$CFG"` (holding the fresh logins) stays
  in effect for the build and the `trap` (AC5). No export, no reassignment.
  The re-check reads the host config, so the new logins are never handed to
  `buildx inspect`/`docker inspect`.
- `set -euo pipefail`: a failing `docker inspect` makes the pipeline fail,
  so `|| RUN=''`, and the compare stops on the empty value. Same for
  `NODES`.
- On a stop, `exit 1` fires the existing `trap`: both logouts and
  `rm -rf "$DOCKER_CONFIG"`. No token, `T` or `S` is referenced (`T` is
  already unset), so nothing secret can be printed.
- The pre-prompt check (single node, `--bootstrap`, `RUN=`, compare) is not
  touched and stays before the first `read -rs -p` (AC4).

Alternatives rejected:
- Moving the whole check after the prompts: removes the fail-early check
  (the maintainer would create tokens for a broken builder); AC4 keeps it.
- A different message for the re-check: would break byte-identity with the
  pre-prompt lines for no gain (the maintainer knows a stop came after the
  prompts because the prompts were shown).
- `docker --context <Endpoint>` targeting (L-3): out of scope.

## Files to change
- `RELEASING.md`
  - Step 6 push block: insert the re-check lines after the second `unset T`,
    before `docker buildx build`.
  - R4 push block: the same, byte-identical.
  - Step 6 prose (the paragraph ending "...create the pinned builder
    again. So the pinned BuildKit, and no other builder, receives the
    registry logins and pushes the image."): add, before "So the pinned
    BuildKit...", the sentence: "Right before `docker buildx build`, after
    the logins, it checks the builder again the same way, without
    bootstrapping it, because the logins reach BuildKit only with the
    build; if it stops there, the `trap` has logged out, and you revoke
    both tokens."
  - R4 prose ("Before the first token prompt it checks the `sync-release`
    builder as step 6 does (...) and stops otherwise."): change the end to
    "... and stops otherwise, and checks it again right before
    `docker buildx build`."
- `apps/sync-server/test/release-files.test.ts`
  - `has exactly two BK lines, identical checks in both push blocks (#108, C1, C6)`:
    `toHaveLength(6)` becomes `toHaveLength(10)` (option A: 8) with the
    comment `// 6 pre-prompt checks plus the re-check before the build (#145)`.
  - New `it.each` over step 6 and R4 (in the same `describe`, next to the
    #108 tests), see the test plan.

## Data model / contracts / Docker
No database. No API or realtime contracts. Docker impact: none on the
images or compose; the change is in the documented release shell only.

Docs impact: `RELEASING.md` step 6 and R4 prose (above). No README,
`docs/conventions.md` or other docs change. `docs/roadmap.md` not touched.

## Risks / edge cases
- Residual window: the time between the re-check and the build is one
  command, not the token-typing time. Not closable from a shell script;
  acceptable (the threat needs the maintainer's own local action).
- A stopped (not removed) `sync-release0` container that still has the
  pinned image passes the re-check, and the build starts it. Correct: it is
  the checked BuildKit.
- Existing #108 test `stops before the first token prompt ...` uses
  `findIndex` (first occurrence), so its order assertions still see the
  pre-prompt lines. Its `DOCKER_CONFIG=`-prefixed-lines assertion only
  matches lines that *start* with `DOCKER_CONFIG=`; the re-check has none
  (no bootstrap), so it still equals `[lines[bootstrap]]`.
- R4 test `pushes only a checked clone ...` counts `unset T` (2): unchanged.
- `prettier --check .` formats Markdown; the shell fence content is not
  reflowed, but the prose edits must be wrapped as prettier leaves them.
  Run `pnpm lint` after the prose edit.

## Security-sensitive areas
Security-sensitive: yes
- `RELEASING.md` step 6 and R4 push blocks: the credentialed
  multi-platform push (registry logins, temporary `DOCKER_CONFIG`, `trap`)
  and the #108 builder-pinning controls (C1-C6). The change must not alter
  which config the logins go to, must not print secrets, and must keep the
  pre-prompt check unchanged.

## Implementer model
Implementer model: opus
Reason: security-sensitive credential/builder controls in two blocks that
must stay byte-identical, with existing #108 pins to keep green.
(Mechanically small; opus by rule for `Security-sensitive: yes`.)

## Test plan
Run: `pnpm --filter @mosherw/sync-system-server exec vitest run test/release-files.test.ts`,
then `pnpm lint` and `pnpm typecheck`. No Redis/integration suites.

New test, `it.each([['6. The server image'], ['R4. Push the image']])`,
name `checks the builder again right before the build in %s (#145, #108 L-2)`,
using the existing `pushCode(heading)` helper:
- `lines` = trimmed lines; `lastUnset = lines.lastIndexOf('unset T')`;
  `build` = index of the line starting
  `docker buildx build --builder sync-release`.
- `between = lines.slice(lastUnset + 1, build)`. Expect exactly one comment
  line (`startsWith('#')`) and the rest to equal, in order, the pre-prompt
  lines found by first occurrence: `[nodes, single, run, compare]`
  (option A: `[run, compare]`). Equality by value proves byte-identity with
  the pre-prompt check and puts the re-check after the last `unset T` and
  directly before the build (AC1, AC2, AC6).
- `between` contains no `--bootstrap`, no `export`, no `$T`/`${T`, no `$S`
  (AC5); `code.split('export DOCKER_CONFIG=').length - 1` is still 1.
- The compare copy ends with `exit 1; }` and contains
  `docker buildx rm sync-release` and `create the pinned builder again` (AC3).
- The pre-prompt `compare` index is still before the first `read -rs -p`
  (AC4; also covered by the existing #108 test).
- Prose: the flattened step 6 text contains
  "it checks the builder again the same way, without bootstrapping it";
  the flattened R4 text contains
  "checks it again right before `docker buildx build`" (AC8).

Updated test: checks count 10 (A: 8), R4 still equal to step 6 (AC6, AC7).
AC9: the full `release-files.test.ts`, `pnpm lint`, `pnpm typecheck` pass.

Mapping: AC1/AC2 → new test `between` equality; AC3 → compare-copy
assertions; AC4 → existing #108 order test + new prompt-order assertion;
AC5 → no export/bootstrap/token in `between`, export count 1; AC6 → count
pin + new test; AC7 → identical-checks test; AC8 → prose assertions; AC9 →
the commands above.

## Implementation chunks
1. `fix(release): check the builder again right before the push build`
   (both push blocks in `RELEASING.md`, plus the `toHaveLength` update in
   the test so this commit stays green)
2. `test(release): pin the builder re-check before the push build`
   (the new `it.each`, without the prose assertions)
3. `docs(release): say the builder is checked again before the build`
   (step 6 and R4 prose, plus the two prose assertions in the new test)
