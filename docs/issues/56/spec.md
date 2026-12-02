# Spec: #56 test(server): harden repo-hygiene ci.yml trigger and permissions checks

Issue: https://github.com/MosheRW/sync-system/issues/56 (follow-up to #54 / PR #55)

## Problem
The ci.yml checks in `apps/sync-server/test/repo-hygiene.test.ts` can be bypassed:
- L1: `workflowTriggers()` line scan of the `on:` block misses an extra trigger written as a quoted key (`"workflow_run":`), with a space before the colon (`workflow_run :`), or after a column-0 comment inside `on:` that ends the scan early.
- L2: the permissions regex confirms `contents: read` but does not reject extra top-level scopes (e.g. `actions: write`) or job-level `permissions:` blocks.

## Acceptance criteria
- [ ] Each L1 form (quoted key, space before colon, column-0 comment inside `on:` hiding later keys) makes the repo-hygiene test fail.
- [ ] An extra top-level permission scope makes the test fail; the top-level block must hold only `contents: read`.
- [ ] A job-level `permissions:` block makes the test fail.
- [ ] The committed `ci.yml` (paused state, ADR 0018) passes.
- [ ] The restored active `ci.yml` state passes.

## Out of scope
- Other checks in `repo-hygiene.test.ts` and `docs/operator-guide.md` (covered by #59, #60).
- `docs/roadmap.md`.
- Changing `ci.yml` itself.

## Open questions
None.
