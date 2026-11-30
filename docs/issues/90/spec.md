# Spec: fix(release): harden REL/IMG guards in RELEASING.md before rm -rf

Issue: https://github.com/MosheRW/sync-system/issues/90 (follow-up to #81 / PR #84)

## Problem
In the RELEASING.md Phase B setup, `REL` is exported from `V` before `V` is
validated, so a bad value stays exported when the check fails. Step 8's guard
pattern `"$HOME"/sync-release-[0-9]*` lets `*` match `/`, so a malformed `V`
such as `1/../..` passes and `rm -rf` can hit a folder outside the release
folders. Step 6's guard also passes when `REL` is empty and `IMG=/image`.
Only the maintainer's own input can trigger this (low severity).

## Scope
- RELEASING.md Phase B setup: validate `V` with a strict version regex before
  exporting `REL` / `IMG`.
- Step 6 push/check blocks: require a non-empty `REL`, and `IMG="$REL/image"`.
- Step 8 cleanup: check the version format of `V` and that `REL` equals
  exactly `"$HOME/sync-release-$V"` before `rm -rf`.
- Pin the guards in `apps/sync-server/test/release-files.test.ts`.

## Acceptance criteria
- [ ] `REL` is not exported when `V` fails validation (strict version regex runs first).
- [ ] Step 8 refuses any `V` that is not a valid version and any `REL` that differs from `$HOME/sync-release-$V`.
- [ ] Step 8 guard refuses `V=1/../..`-style values (path separators / `..`), so `rm -rf` never runs.
- [ ] Step 6 refuses an empty `REL` (and `IMG` is `"$REL/image"`).
- [ ] `release-files.test.ts` fails if any of these guards is removed.

## Out of scope
- RELEASING.md step 2 and `ci.yml` (issue #91, runs in parallel).
- BuildKit digest check in step 6 push blocks (#108).
- Reader release step R2 wording (#100).
- `docs/roadmap.md`.

## Open questions
- None.
