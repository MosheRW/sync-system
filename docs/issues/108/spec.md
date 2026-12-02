# Spec: #108 fix(release): check that sync-release runs the pinned buildkit before the ghcr push

Issue: https://github.com/MosheRW/sync-system/issues/108 (follow-up to #82, PR #96,
low advisory A-1 from the security code review)

## Problem
The GHCR push blocks in `RELEASING.md` run `docker buildx inspect sync-release`
before the first token prompt, but that only checks that a `sync-release`
builder exists. It doesn't check that the builder runs the pinned BuildKit
image (`moby/buildkit:v0.35.1@sha256:baf6138e…`). On a machine that still has
an older, unpinned `sync-release` builder, if the manual `docker inspect` check
is skipped, the registry logins and the push go to an unpinned BuildKit.

There are two push blocks:
- `RELEASING.md` step 6, the server image (Phase B).
- `RELEASING.md` R4, the reader image (Reader image release).

## Acceptance criteria
- [ ] Both push blocks (step 6 server image and R4 reader image) stop before any token prompt when `sync-release` does not run the pinned BuildKit reference.
- [ ] The pinned reference in the check is identical to the one in the `docker buildx create` lines and the bump note.
- [ ] `apps/sync-server/test/release-files.test.ts` fails if the check is removed from either block or if its reference differs from the create lines.

## Constraints
- Build on what is already on `main`: the #90 (PR #115) `REL`/`IMG` guards in
  the push blocks and the #91 (PR #119) changes stay as they are. This fix adds
  to them; it doesn't remove or weaken them.
- The check fails closed with a clear message that tells the maintainer to run
  `docker buildx rm sync-release` and create the pinned builder again.

## Out of scope
- Bumping the BuildKit version or digest.
- #122 (L1/L2: refuse hand-set or symlinked `REL`/`IMG` in step 6) and #100,
  which also edit `RELEASING.md` step 6 near this block, unless the user folds
  #122 in at Gate 2.
- `docs/roadmap.md` (do not edit).

## Open questions
- #122 and #100 touch `RELEASING.md` step 6 next to this change. Keep them
  separate (default), or fold #122 into this PR? User decides at Gate 2.
