# Spec: #122 fix(release): tighten step 6 REL/IMG guards (hand-set REL, symlinks)

Issue: https://github.com/MosheRW/sync-system/issues/122
Path: fast. Type: fix. Severity: low.
Branch: `fix/122-step6-rel-img-guards`, **stacked on #128 / PR #140**
(branched from the tip of `origin/fix/128-reader-r2-check-mode`, `3b7b30f`).
Retarget or rebase after #140 merges.

## Problem
Follow-up to #90 (PR #115), from its security reviews
(`docs/issues/90/security.md` on branch `fix/90-release-rel-guards`).

- **L1 (hand-set `REL`):** `RELEASING.md` step 6's check block guard only
  requires a non-empty `REL` and `IMG="$REL/image"`. A hand-set `REL` such as
  `$HOME` still lets `rm -rf "$D/src"` run, which deletes `~/image/src`.
  Proposed fix: accept `REL` only if it equals `"$HOME/sync-release-$V"`, or
  when `MODE=dry-run` (the dry run uses `REL="$(mktemp -d)"`).
- **L2 (symlinks):** step 6 has no symlink check before `rm -rf "$D/src"`.
  Proposed fix: add `[ ! -L "$REL" ] && [ ! -L "$IMG" ]` to the guard. This
  mainly matters on Linux and macOS.

## Acceptance criteria
- [ ] AC1: Step 6's check block refuses (exits non-zero before any `rm -rf`)
  a `REL` that is neither `"$HOME/sync-release-$V"` nor a dry-run folder
  (`MODE=dry-run`).
- [ ] AC2: Step 6's check block refuses a symlinked `REL` or `IMG` before any
  `rm -rf`.
- [ ] AC3: The documented Phase B setup and the dry run (`MODE=dry-run`,
  `REL="$(mktemp -d)"`) still pass the new guard unchanged.
- [ ] AC4: Both guards are pinned in
  `apps/sync-server/test/release-files.test.ts`. A test fails if either guard
  is removed or moved after the `rm -rf`.
- [ ] AC5: The existing #90, #82, #91 and #108 guard and check assertions in
  the test file keep passing unchanged.

## Out of scope
- Changes to other steps' guards (covered by #90), including the reader
  blocks R3/R4 (they rely on `IMG` only).
- `docs/roadmap.md`.

## Notes
- **Stale line references.** #108 (PR #133, merged into `main`) changed
  step 6's push blocks (pinned BuildKit check, single-node assertion). The
  issue's "around line 510" is stale: on this branch's base the check block
  guard is at `RELEASING.md` ~L530 and the push block guard at ~L620. The
  plan needs a small text rebase over #108's step 6.
- #108's security review (`docs/issues/108/security.md`, section "#122 if
  folded in") notes that the symlink guard also matters in the **push** block:
  it ensures the build context `"$D/src"` is the maintainer's own `chmod 700`
  folder, so another local user can't swap files between the clean-tree check
  and `docker buildx build`. See Open questions.
- The Phase B setup already refuses a symlinked `REL` at creation
  (`[ ! -L "$REL" ] || ...`); step 6 must re-check because a resumed or other
  terminal may not have run the setup.
- Stacked on #128 because both touch `RELEASING.md` and
  `apps/sync-server/test/release-files.test.ts`.

## Optional items for the user to decide at Gate 2
Untracked low advisories from #108's security review
(`docs/issues/108/security.md` on `main`). Each can be folded in, split into a
follow-up issue, or accepted:
- **L-2 (TOCTOU):** re-check the builder image (the `RUN=` read and compare,
  without bootstrap) right before `docker buildx build` in the push blocks,
  where credentials actually reach BuildKit.
- **L-3 (context vs endpoint):** `docker inspect` uses the host's current
  Docker context, while the build uses the builder's stored endpoint. Either
  document "create and push with the same current Docker context" in the
  step 6 prose, or target `docker --context <Endpoint>` parsed from
  `docker buildx inspect`.
- **R4 clean-tree check missing `--ignored`:** R3/R4 use
  `git -C "$D/src" status --porcelain` (RELEASING.md ~L883 and ~L948), while
  step 6 uses `status --porcelain --ignored`. Align R3/R4 with step 6.

## Open questions
1. Should the tightened guard (AC1, AC2) also apply to step 6's **push**
   block, which currently has the same weak `[ -n "${REL:-}" ] && [ "${IMG:-}" = "$REL/image" ]`
   guard? #108's security review recommends it (symlinked build context).
   PM recommendation: yes, both blocks.
2. Is `MODE=dry-run` alone enough to accept a non-release `REL`, given a
   hand-set `MODE=dry-run` would bypass AC1? Alternative: in dry-run mode also
   require `REL` to be under the system temp dir and never equal
   `"$HOME/sync-release-$V"` (the dry run's own comment says "never the release
   folder of the same V"). Architect to propose; user decides at Gate 2.
