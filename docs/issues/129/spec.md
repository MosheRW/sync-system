# Spec: #129 chore(release): release the fixed group (next version)

Issue: https://github.com/MosheRW/sync-system/issues/129
Path: fast. Change type: chore. Stacked on #164 (branch `chore/164-review-findings`); merge bottom-up.

## Problem
`@mosherw/sync-system-client` on main differs from the published 1.0.0, so the #92 guard fails `pnpm release:dry-run` (see #128). Since v1.0.0, packages/client and apps/sync-server have releasable changes; packages/protocol and packages/react have none. The fixed group (protocol, client, react, server) shares one version per ADR 0016. The stack also includes the `ws` fix (#163).

## Scope for agents (this run)
Agents prepare the release on the branch only: changesets plus the version bump commit, so that `pnpm release:dry-run` passes. Agents do NOT publish to npm, create tags, or push images. The user performs the release by hand per RELEASING.md Phase A/B.

## Acceptance criteria
- [ ] AC1: Changesets exist for every package with releasable changes (client, server, including the `ws` bump and the #164 fix). Confirm protocol and react are unchanged, and whether `storage` is a published package needing one (record the finding).
- [ ] AC2: The version bump commit moves the whole fixed group to the same next version per ADR 0016 (version per Gate 2 decision).
- [ ] AC3: `pnpm release:dry-run` passes on the branch after the bump, including the #92 guard.
- [ ] AC4: lint, typecheck, test and build pass.
- [ ] AC5: No publish, tag or image push is performed by any agent; the PR description states the remaining manual steps (RELEASING.md Phase A/B), which the user runs.

## Out of scope
- Publishing, tagging, pushing images (user, by hand).
- The reader image release (reader-v1.0.0 done).
- Changing the R2 procedure (see #128).

## Open questions (for Gate 2)
- Patch 1.0.1 (as the issue requests) vs minor 1.1.0: the server gained `_FILE` secret files and the shared join budget since 1.0.0.
