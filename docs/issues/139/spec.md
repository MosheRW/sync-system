# Spec: #139 fix(release): Node image bump dry run can fail the #92 integrity check on a new image digest

Issue: https://github.com/MosheRW/sync-system/issues/139
Path: fast. Type: fix.

Stacked on #156 (`fix/145-builder-recheck`), which is stacked on #154.
Merge bottom-up: #154, then #156, then this PR. #145's code is not on
`fix/145-builder-recheck` yet; this branch picks it up later by merging
`fix/145-builder-recheck` into it (never a rebase).

## Problem
`RELEASING.md` → "Before you start" → the Node image bump procedure runs
the [Dry run (QA)](../../../RELEASING.md#dry-run-qa) step 2 block
(`MODE=dry-run`) twice on the new image digest and diffs the two
`INTEGRITY.txt` files to set the new baseline.

Since #92, `MODE=dry-run` asks the registry for each checked tarball's
version. When that version is already on npm (the normal case on `main`
between releases), it compares the local tarball sha512 with the published
`dist.integrity` and fails on a mismatch. A new image digest can bundle a
different zlib ("Known limits"), so the tarball bytes, and therefore the
sha512, change while the content does not. The bump then fails with
`local sha512-... differs from the published ...` although no source
changed, and the procedure itself says never to treat a failed run as
passed. The maintainer has no green path for a digest-only bump.

Found by #100's architect (`docs/issues/100/architecture.md`, branch
`fix/128-reader-r2-check-mode`).

## Acceptance criteria
- [ ] AC1: On a checkout whose `packages/*` versions are already published
      on npm and whose sources match the released tag, following the Node
      image bump procedure in `RELEASING.md` exactly as written, with a new
      `NODE_IMAGE` digest whose zlib output differs from the old one, ends
      green: no step of the procedure fails, and none tells the maintainer
      to ignore a failure.
- [ ] AC2: The procedure still produces two `INTEGRITY.txt` files (or
      equivalent per-tarball sha512 lines) from two separate runs on the new
      digest, the documented `diff` of them must print nothing, and their
      values are recorded in the PR as the new baseline (current behaviour
      kept).
- [ ] AC3: The bump procedure never compares its values with the old
      digest's values or with the published `dist.integrity` in a way that
      can fail on a zlib-only difference.
- [ ] AC4: The packages release (Phase B step 2, `MODE=release`) and its
      dry run ("Dry run (QA)" step 1, `MODE=dry-run`) still run the #92
      registry check unchanged: not published → `npm publish --dry-run` (dry
      run) / publish path; already published with matching sha512 →
      `already on npm, integrity matches`; mismatch → the run fails;
      registry error or `NODE_TLS_REJECT_UNAUTHORIZED=0` → the run fails.
      Existing tests for these cases (`scripts/release/dry-run.test.ts`)
      pass without being weakened or removed.
- [ ] AC5: The #92 guard code itself (`scripts/release/dry-run.ts`
      registry lookup and comparison) is unchanged in behaviour for every
      mode that already uses it; any new way of skipping the comparison is
      reachable only from the image bump procedure, is explicit (named
      mode or flag, never a default or a fallback on error), and cannot be
      selected by `MODE=release`.
- [ ] AC6: A test in the existing release test suites
      (`apps/sync-server/test/release-files.test.ts` and/or
      `scripts/release/*.test.ts`) pins the new behaviour: the bump
      procedure's text/block no longer runs a path that compares with
      `dist.integrity`, and the packages dry run still does.
- [ ] AC7: `RELEASING.md` "Known limits" (zlib note) and the bump
      procedure agree: the procedure states why the registry comparison is
      not part of a digest bump and that the next packages release (with a
      version bump) publishes tarballs built on the new digest.
- [ ] AC8: `pnpm lint` (prettier and docs link check) and the affected
      package tests pass.

## Out of scope
- Reader step R2 and its `MODE=check` (#128) and #100.
- Changing the #92 guard's semantics, its error messages, or the
  registry it queries.
- Making tarballs byte-identical across image digests (zlib pinning).
- The gitleaks image bump procedure.
- `docs/roadmap.md`.

## Open questions
- Q1: Should the bump procedure keep any check against the published
  packages, for example a content-level comparison (unpacked file list
  and file hashes equal to the published tarball), or is the run-to-run
  `diff` on the new digest enough? This decides how much supply-chain
  assurance a digest bump keeps; the architect should propose options.
