# Spec: #134 test(server): close secrets-context gap and add CODEOWNERS for the ci.yml guard

Issue: https://github.com/MosheRW/sync-system/issues/134
Follow-up to #56 (PR #107): two low advisories (L-1, L-2) from the security
code review of PR #107, grouped because both harden the same `ci.yml` guard.

## Problem
- **L-1:** `apps/sync-server/test/repo-hygiene.test.ts` asserts `ci.yml`
  does `not.toContain('secrets.')`. That misses the bracket form
  `${{ secrets['X'] }}` and the whole-context form `${{ toJSON(secrets) }}`,
  and the policy helper `apps/sync-server/test/helpers/workflow-policy.ts`
  doesn't catch them either. Pre-existing; fork PRs get no secrets anyway.
- **L-2:** there is no `.github/CODEOWNERS`, so one PR can weaken `ci.yml`
  and the policy helper together and the test still passes.

## Scope
- L-1: also reject `/\bsecrets\s*[\[)]/` and `toJSON(secrets` (or any bare
  `secrets` context reference inside `${{ }}`), with test fixtures.
- L-2: add `.github/CODEOWNERS` covering `.github/workflows/**`,
  `apps/sync-server/test/helpers/workflow-policy.ts`, and
  `apps/sync-server/test/repo-hygiene.test.ts`.
- Docs note: enabling "Require review from Code Owners" in branch protection
  is a repo setting the owner turns on by hand.

## Acceptance criteria
- [ ] A `ci.yml` using `secrets['X']` or `toJSON(secrets)` makes the repo-hygiene/policy test fail; the committed paused and restored active `ci.yml` still pass.
- [ ] `.github/CODEOWNERS` exists and names an owner for the workflow files and the policy helper.
- [ ] Docs note that branch protection must require Code Owner review (manual setting).

## Out of scope
- Turning on the branch-protection setting itself (manual owner step).
- Other workflow hardening beyond the `secrets` context forms above.
- `docs/roadmap.md`.
