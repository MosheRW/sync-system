# Architecture: #139 fix(release): Node image bump dry run can fail the #92 integrity check on a new image digest

Path: fast. Branch `fix/139-node-bump-integrity`, stacked on #156
(`fix/145-builder-recheck`, itself on #154); merge bottom-up. #145's code
reaches this branch later by a merge, never a rebase. #145/#146 change step 6,
R3 and R4 of `RELEASING.md`. This plan changes "Before you start", step 2 and
"Known limits", so the merges should not conflict.

## Repo layout
- Layout: `monorepo` (pnpm workspaces, no submodules). One branch, one PR.
- Affected: root `RELEASING.md`, `scripts/release/` (root `node --test`),
  `apps/sync-server/test/release-files.test.ts` (vitest), `docs/`.
- Checks: root `node --test "scripts/release/*.test.ts"`,
  `pnpm --filter @mosherw/sync-system-server exec vitest run test/release-files.test.ts`,
  root `pnpm lint` (release lint, prettier, docs link check), root
  `pnpm typecheck` (includes `tsc -p scripts`). No Redis suites, no docker
  builds, no `npm publish`.

## Decisions
One ADR, two parts: [0029](../../decisions/0029-node-image-bump-verification.md) (Proposed).

**D1. How the bump avoids the #92 registry comparison**
| Option | What | Trade-off |
|---|---|---|
| **1. `MODE=image-bump` (recommended)** | New step 2 mode. The container runs the same commands as `MODE=release` (`pnpm pack:check --out /out`); only the bump procedure sets it | `dry-run.ts` is not changed at all. Explicit, never a default. A leftover value in a Phase B shell runs exactly the release commands. One more mode to test |
| 2. Reuse `MODE=release` | The bump runs step 2 as a release | No new mode, but the bump reads as Phase B and tests can't tell the two apart |
| 3. Skip flag/env in `release:dry-run` | A switch inside the #92 guard | Changes the guard, and an env var can leak in from a shell. Rejected (AC5) |

**D2 (spec Q1). What checks the content on a digest bump**
| Option | What | Trade-off |
|---|---|---|
| A. Run-to-run diff only | Two runs on the new digest, `diff` of `INTEGRITY.txt` (today's text) | No new code. Proves only that the new image packs the same bytes twice. A new image that changes the packed files passes, and the next release publishes them |
| B. Compare with the published npm tarballs | Pack the released tag on the new digest, download the published tarballs, check them against `dist.integrity`, compare the unpacked files | Compares with what users installed. But it adds network code that unpacks untrusted gzip/tar and widens the #92 surface, it needs the released tag as source, and a registry outage blocks the bump. Needs its own re-plan and security re-review |
| **C. Compare with an old-digest build, checked in the old image (recommended)** | One `MODE=image-bump` run on the current pin before the swap, kept as `$REL/old`. After the two new-digest runs, the new `scripts/release/same-content.ts` compares old against new per package (entry list, types, per-file sha512). It runs in a container of the **old** image with `--network none` and read-only mounts | Turns "content stays the same" (Known limits) into a machine check. Ignores zlib-only differences by design (AC3). No network, no untrusted input. Costs one extra step 2 run, a small script and a test. A real Node-induced change in the build output would stop the bump, which is a finding to review |

Recommendation: **D1 option 1 + D2 option C.** If the user picks A, drop
chunk 2 and the `same-content` steps; everything else stays. If the user
picks B, the plan goes back to the architect (and security plan review).

Note on AC4: in the current code `MODE=release` never runs the registry
lookup; it runs `pnpm pack:check --out /out`. The #92 check runs only under
`MODE=dry-run` (Dry run (QA) step 1). This plan leaves both paths unchanged,
so AC4 holds as "unchanged". The packages dry run keeps the check.

## Approach
1. **Step 2 block** (`RELEASING.md` "### 2. Build container"):
   - `case "$MODE" in release|dry-run|check|image-bump) ;; *) echo 'MODE must be release, dry-run, check or image-bump'; exit 1 ;; esac`.
     The default stays `MODE="${MODE:-release}"`.
   - Container script: leave the `check` and `dry-run` branches as they
     are. The final `else` (release) stays `pnpm pack:check --out /out`
     + `cat`. `image-bump` goes into that same `else` branch: same commands,
     so a mode mix-up cannot weaken anything. No new single quotes in the
     script (the existing test forbids them).
   - Host side: unchanged (`check` skips the copy; every other mode copies
     `/out` and prints the lines).
   - The `MODE` paragraph under the block: add `image-bump` (the Node image
     bump in "Before you start": the release commands, no registry lookup,
     no `npm publish --dry-run`), and say that only that procedure uses it.
2. **Node image bump bullets** ("Before you start"). Replace the "Run the dry
   run's step 2 block (`MODE=dry-run`) twice" bullet with:
   - Setup: `export V=<current version> REL="$(mktemp -d)" MODE=image-bump`,
     with `REF`/`M` as in the Dry run (QA).
   - **Before** replacing the digest (C): run step 2 once on the current pin
     with `REF=main` and `M="$(git rev-parse main)"`, then
     `mv "$REL/out" "$REL/old"`.
   - Replace the digest, commit, set `REF`/`M` to the bump branch, and run
     step 2 **twice**. Keep the existing `cp .../integrity-run1.txt` +
     `diff` lines (AC2). The values are the new baseline, recorded in the PR.
   - (C) Run the `same-content` check in the **old** image (`OLD_NODE_IMAGE=`
     the replaced pin):
     `docker run --rm --network none --read-only -v "<repo>:/src:ro" -v "$H/old:/old:ro" -v "$H/out:/new:ro" -w /src "$OLD_NODE_IMAGE" node scripts/release/same-content.ts /old /new`.
     It must print `same-content: ok` and three `content-sha512-` lines
     (record them in the PR). On any difference, stop: the new image changes
     what is packed.
   - Say why: the bump does not compare with `dist.integrity` or with the
     old digest's sha512 values, because a new zlib changes the bytes but not
     the content. The next packages release (with a version bump) publishes
     tarballs built on the new digest, and the #92 check applies from that
     version on (AC7). Then `unset MODE REF M` and `rm -rf "$REL"`.
   - Remove the "Never treat a failed run as passed" conflict: the bump no
     longer runs a path that can fail on a zlib-only difference (AC1).
3. **Known limits** (zlib bullet): one sentence saying that the bump uses
   `MODE=image-bump` (no registry comparison), with the content check in the
   old image (C), and linking ADR 0029. The rest of the bullet stays.
4. **`scripts/release/same-content.ts`** (C only, new, Node built-ins
   only, reuses `lib.ts`):
   - `node scripts/release/same-content.ts <oldDir> <newDir>`: exactly two
     args, otherwise a usage error.
   - Each dir must hold exactly `INTEGRITY.txt` and the three literal names
     `tarballName(pkg.name, version)` for `PUBLISHED`, where the version is
     read from `packages/*/package.json` (`readManifest`). Regular files
     only (`lstat`, no symlinks). Each tarball must be under a fixed size cap
     (for example 20 MiB) before it is read. File names are never taken
     from the directory listing.
   - Exported pure functions for tests:
     `contentEntries(entries: TarEntry[]): Map<path, {type, sha512}>` (fails
     on a duplicate path), `contentDigest(map): string` (`content-sha512-<b64>`
     over the sorted `type path sha512` lines),
     `compareContent(file, old, new): string[]` (missing, extra, type
     differs, content differs, by path).
   - Prints `<file> content-sha512-...` per tarball and `same-content: ok`;
     any problem goes to stderr and gives exit code 1. It does not touch the
     network and does not write any files.
   - `readTarball` (and so `lib.ts`) stays unchanged. Mode bits and mtimes
     are not compared (`readTarball` doesn't parse them, and pnpm normalises
     them). Note this in the script header.
5. **No change** to `dry-run.ts`, `dry-run.test.ts`, `pack-check.ts`,
   `lib.ts`, step 4, step 5, step 6, the reader steps, or the Dry run (QA)
   section (it keeps `MODE=dry-run`).

Rejected: a skip flag in `dry-run.ts` (see D1.3), and computing content
digests inside the new image during step 2 (that image would grade its
own output).

## Files to create / modify
- `RELEASING.md`: the step 2 `case` line and `MODE` paragraph, the Node image
  bump bullets, and the Known limits zlib bullet.
- `apps/sync-server/test/release-files.test.ts`: the new and updated
  assertions (test plan).
- `scripts/release/same-content.ts` (new, C): the content comparison CLI.
- `scripts/release/same-content.test.ts` (new, C): its unit tests.
- `docs/decisions/0029-node-image-bump-verification.md`: Proposed now, Accepted in chunk 1.
- `docs/conventions.md`: the "Tarball reproducibility" row (bump uses
  `MODE=image-bump` + the content check; link 0029), and the ADR number
  note (next free: 0030).
- `docs/issues/139/STATE.md`.

## Contracts
- Step 2 `MODE`: `release` (default) | `dry-run` | `check` | `image-bump`.
  `image-bump` runs the same container commands and host output as
  `release`. Any other value stops the block before anything is created.
- `same-content.ts`: args `<oldDir> <newDir>`. Exit 0 with three
  `<file> content-sha512-<b64>` lines and `same-content: ok`. Exit 1 with
  `same-content: <file>: <path>: <reason>` lines, or a dir/usage error.
- Data model: none. API/realtime: none.

Docker impact: none to images or compose. The bump procedure gains one
`docker run --network none --read-only` of the old pinned image (C).

Docs impact: `RELEASING.md` (it is the change), `docs/conventions.md` row,
ADR 0029. README and self-hosting are not affected. Do not edit `docs/roadmap.md`.

## Risks / edge cases
- Windows Git Bash: the new `docker run` needs `MSYS_NO_PATHCONV=1` and
  `cygpath -m` for host paths, like the other blocks (`H=`). Write it as one
  `( set -euo pipefail ... )` block.
- `REF=main` for the old run: the bump PR must not change package sources.
  If it does, C fails, which is correct (the bump is its own PR).
- A leftover `MODE=image-bump` in Phase B gives the same commands as
  `release`. Step 6's dry-run folder guard still requires `MODE=dry-run` for
  a `mktemp -d` `REL`. The Phase B setup `unset` line already clears `MODE`.
- `release-files.test.ts` "pins both containers by digest (L1)" requires
  every `node:24…` in a shell block to be `@sha256:<64 hex>`. Never put a
  second literal digest in the docs. Derive the old pin from `main`, e.g.
  `OLD_NODE_IMAGE="$(git show main:RELEASING.md | grep -m1 -oE "NODE_IMAGE='[^']+'" | cut -d"'" -f2)"`,
  and check it with `[[ "$OLD_NODE_IMAGE" =~ ^node:24@sha256:[0-9a-f]{64}$ ]]`.
  If a pattern like that trips the L1 regex, add a narrow skip for that one
  form, the way the gitleaks test skips its format check. Assert that the
  new digest differs from the old one.
- Existing test "step 2 has a check mode" slices `checkBranch` up to the
  first `elif`. Keep `check` first and `dry-run` second.

## Security-sensitive areas
Security-sensitive: yes
- Supply-chain integrity: the release procedure's integrity guard (#92) and
  the Node image bump verification (`RELEASING.md` "Before you start", step 2).
  The guard code is not changed, but which path the bump takes changes.
- `MODE` allow-list in the step 2 block (an input that picks the code path).
- New script `scripts/release/same-content.ts` (C) that unpacks gzip/tar
  (input from this procedure's own builds; size caps, literal names, no
  symlinks) and its `docker run` (network off, read-only mounts).
- No secrets, tokens, dependencies, endpoints or user data.

## Implementer model
Implementer model: opus
Security-sensitive release procedure with an ADR and a new script; the exact
shell and Windows path handling need care.

## Test plan
No docker builds, no Redis suites, no `npm publish`.
- AC4, AC5 (guard unchanged): `scripts/release/dry-run.test.ts` passes
  unmodified (`git diff` shows no change to `dry-run.ts`/`dry-run.test.ts`).
- AC5, AC6 (`release-files.test.ts`, new `it`s in the step 2 / reader describe
  or a new `describe('Node image bump (#139, ADR 0029)')`):
  - the step 2 `case` line lists exactly `release|dry-run|check|image-bump`
    and sits before `git bundle create`. The default is still
    `MODE="${MODE:-release}"`.
  - the container script still runs `pnpm release:dry-run` only in the
    `dry-run` branch, and `pnpm pack:check --out /out` in the final `else`.
    No branch for `image-bump` runs `release:dry-run` or `npm publish`.
  - every `MODE=image-bump` in `RELEASING.md` lies inside the "Before you
    start" Node image bump bullets. The Dry run (QA) section still contains
    `MODE=dry-run` and no `image-bump`. Steps 4 and 6 and the reader section
    don't mention `image-bump`.
  - the bump bullets contain `MODE=image-bump`, `twice`, the `cp` and `diff`
    lines, `baseline`, `dist.integrity`, and "next packages release". They do
    not contain `MODE=dry-run` (AC3, AC7). With C: `same-content.ts`,
    `--network none`, `OLD_NODE_IMAGE`, `mv "$REL/out" "$REL/old"`.
  - update `states the tarball reproducibility scope and the after-bump checks`:
    replace `[dry run](#dry-run-qa)` with the new text. Known limits contains
    `image-bump` and the `0029` link.
- AC2: the `cp`/`diff` assertions kept (above).
- C (`scripts/release/same-content.test.ts`, `node:test`, building tarballs
  with `gzipSync` as `pack-check.test.ts` does):
  - same entries at gzip levels 1 and 9: the bytes differ, the content
    digests are equal, and there are no problems (AC3 in miniature).
  - one file's content differs: reported by path. Missing entry, extra
    entry, type change, duplicate path: each reported.
  - directory checks (temp dirs): a missing tarball, an extra file, a
    symlink, or an oversized file each fail. Names come from `PUBLISHED` +
    version.
- AC1: read the bump procedure through; nothing in it tells the maintainer
  to ignore a failure. No live docker run in this issue (the next real bump
  exercises it).
- AC8: `pnpm lint`, `pnpm typecheck`, root `node --test "scripts/release/*.test.ts"`,
  `pnpm --filter @mosherw/sync-system-server exec vitest run test/release-files.test.ts`.

## Implementation chunks
1. `docs(adr): accept 0029 node-image-bump-verification`: ADR status and
   options as decided at Gate 2, plus the `docs/conventions.md` row and the
   next-free ADR number.
2. `feat(release): add same-content check for node image bumps`:
   `scripts/release/same-content.ts` + `same-content.test.ts` (C only).
3. `feat(release): add image-bump mode to the step 2 block`: `RELEASING.md`
   step 2 `case` line and `MODE` paragraph, plus the step 2 assertions.
4. `fix(release): run the node image bump without the registry check`:
   the "Before you start" bump bullets and the Known limits zlib bullet, plus
   their `release-files.test.ts` assertions (this is the docs chunk).
Each chunk keeps all four checks green.
