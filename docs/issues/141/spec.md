# Spec: #141 test(server): apply the workflow policy to every workflow file, not just ci.yml

Issue: https://github.com/MosheRW/sync-system/issues/141
Follow-up to #134 (PR #138), security plan review low advisory L-2
(`docs/issues/134/security.md`).

## Problem
The workflow policy (`workflowPolicyViolations` in
`apps/sync-server/test/helpers/workflow-policy.ts`) is applied only to
`.github/workflows/ci.yml` (see `apps/sync-server/test/repo-hygiene.test.ts`,
"CI workflow" block). A new workflow file added under `.github/workflows/`
is never checked, so it could use `pull_request_target`, secrets or broad
permissions without the repo-hygiene test failing.

Today `ci.yml` is the only file under `.github/workflows/`.

## Acceptance criteria
- [ ] AC1: Either every `.github/workflows/*.yml` and `*.yaml` file is run
  through `workflowPolicyViolations` (the test enumerates the directory, it
  does not hard-code file names), or a test fails when any workflow file
  other than `ci.yml` exists.
- [ ] AC2: A fixture or temp-dir test shows that an extra non-compliant
  workflow file (for example one using `pull_request_target`) makes the
  check fail, and the failure names the offending file.
- [ ] AC3: The committed workflows (currently only `ci.yml`) still pass, and
  the existing `ci.yml`-specific assertions keep running.
- [ ] AC4: Both extensions `.yml` and `.yaml` are covered by the
  enumeration (or by the "only ci.yml allowed" check).

## Out of scope
- Changing the content of the policy rules themselves.
- Changing `ci.yml` or adding new workflows.
- `docs/roadmap.md`, `RELEASING.md`, `release-files.test.ts`.
- Composite actions under `.github/actions/` (none exist today).

## Open questions
- Which of the two options (enumerate-all vs. allow-list only `ci.yml`) to
  pick: left to the architect. Enumerate-all scales better if more workflows
  are added (e.g. a release workflow from the release chain).
