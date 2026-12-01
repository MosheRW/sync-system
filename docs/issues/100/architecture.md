# Architecture: #100 docs(release): explain integrity-mismatch failure in reader release step R2

Path: fast. Spec: [spec.md](spec.md).

## Repo layout
Single repo with pnpm workspaces (no submodules). Touched: the root
`RELEASING.md` and `apps/sync-server/test/release-files.test.ts`.
Checks: `pnpm lint` (includes `prettier --check .` and the docs link check),
`pnpm --filter @mosherw/sync-system-server test` (vitest, runs
`release-files.test.ts`).

## Decisions
Decisions: none open.

## Approach
Replace the last paragraph of `RELEASING.md` → "Reader image release" →
**R2. Checks in the build container** (currently "It must finish green. With
`MODE=dry-run` it packs the npm packages only to check them ...; ignore the
integrity lines it prints. Then run `unset REF M MODE`.") with a short
paragraph that:

1. keeps "It must finish green" and "no token, nothing published";
2. says that for a package version already on npm the run compares the local
   tarball's sha512 with the published `dist.integrity` (#92), and links to
   [Dry run (QA)](#dry-run-qa) step 1 for the full behaviour instead of
   repeating it;
3. says that if `packages/*` changed since that version was released without
   a version bump, the run **fails** with
   `local sha512-... differs from the published ...`, and that a failed run is
   never counted as passed;
4. says what to do: release the packages with a version bump first, or tag
   the reader on a commit whose `packages/*` match the released packages tag;
5. drops "ignore the integrity lines it prints"; keeps `unset REF M MODE`.

Keep it to one paragraph (about 6-8 lines) and do not touch the code block
or any other section, so #128 can replace the paragraph wholesale.

Alternatives rejected:
- Changing how R2 runs (`MODE=check`): that is #128, out of scope here.
- Repeating the full #92 behaviour list in R2: duplicates Dry run (QA)
  step 1 and doubles what #128 has to rewrite.

## Files to modify
- `RELEASING.md`: rewrite the paragraph after R2's code block as above.
- `apps/sync-server/test/release-files.test.ts`: in the
  `RELEASING.md reader image release` describe block, add one `it` that
  takes `sub('R2. Checks in the build container')` and asserts it contains
  `differs from the published` and `bump`, links `#dry-run-qa`, and does not
  match `/ignore the integrity lines/i`. No existing test pins R2 wording
  (checked: the only "R2" in the file is a risk label in a #81 test name).

## Contracts / data model
None.

Docker impact: none.

Docs impact: `RELEASING.md` (this is the change itself). No README,
conventions or roadmap change; `docs/roadmap.md` is not edited.

## Risks / edge cases
- Prettier reflows Markdown: run `pnpm exec prettier --write RELEASING.md`
  before committing and check the diff is only the R2 paragraph.
- The anchor `#dry-run-qa` already exists; the link check confirms it.
- If #128 lands first, this change is moot (see below).

## Relation to #128

Superseded by #128: yes

#128 removes the npm packages dry run from R2 (a `MODE=check` or a
reader-specific block). After that, R2 never packs or compares tarballs, so
the integrity mismatch this issue documents cannot happen in R2, and #128's
AC "R2 no longer tells the maintainer to ignore failing integrity lines"
covers #100's second AC. Nothing in #100's scope survives #128:

- The packages dry run (Phase A/B, "Dry run (QA)" step 1) already documents
  the #92 comparison, the mismatch failure and the fix ("Run it on the
  released tag, or bump the version"). #100 adds nothing there.
- The reader dry run (QA) runs only R3, never the npm dry run.

Recommendation: fold #100 into #128. #128's PR body says
`Closes #128` and `Closes #100`, and its R2 text replaces this paragraph.
Closing #100 as superseded (or folding it) is the user's call.

If the user still wants an interim fix before #128 (for example, another
reader release is due first), ship this plan as is. It is one paragraph plus
one test, so #128, branched from #100's tip, reconciles by: replacing the R2
paragraph with its own `MODE=check` text, and rewriting the new test to
assert the new mode and that R2 no longer runs `release:dry-run` (keeping the
`not.toMatch(/ignore the integrity lines/i)` assertion).

Independent gap found while checking (not #100's scope, not #128's): the
Node image bump procedure ("Before you start", the bullets above
`NODE_IMAGE`) runs the step 2 block with `MODE=dry-run` **twice** on the new
digest. On a branch whose package versions are already on npm, the #92 guard
compares against the published integrity, and a new digest can ship a
different zlib ("Known limits"), so the bump run can fail with the same
mismatch even with unchanged sources. Suggest a separate follow-up issue.

## Security-sensitive areas
Security-sensitive: no
Docs wording and one test assertion; no code, endpoints, secrets or
dependencies.

## Implementer model
Implementer model: sonnet
Docs-only paragraph plus one assertion-only test following the existing
`sub(...)` pattern in `apps/sync-server/test/release-files.test.ts`.

## Test plan
- AC1, AC2: the new release-files test (contains `differs from the
  published`, `bump`, `#dry-run-qa`; no "ignore the integrity lines"), plus a
  read-through of R2.
- AC3: `pnpm lint` (prettier + `check-links.ts`) and
  `pnpm --filter @mosherw/sync-system-server test` pass locally (CI does not
  run on PR branches, ADR 0018).

## Implementation chunks
1. `docs(release): explain the integrity mismatch in reader step R2`
   (`RELEASING.md`)
2. `test(release): pin the R2 integrity-mismatch wording`
   (`apps/sync-server/test/release-files.test.ts`)

Chunk 1 is the docs chunk; there is no separate docs chunk.
