# Security review (plan): #134 secrets-context gap and CODEOWNERS

Reviewed: [architecture.md](architecture.md) against [spec.md](spec.md),
`apps/sync-server/test/helpers/workflow-policy.ts`, the `CI workflow` block of
`apps/sync-server/test/repo-hygiene.test.ts`, and `.github/workflows/ci.yml`
(paused, plus its `toActive` form). Mode: plan, fast path.

**Verdict: PASS** (0 critical, 0 high, 2 medium, 3 low). The required controls
below are part of the plan. R1 fixes a real bypass in the planned span rule.

## Assets and trust boundaries
- **Asset:** repository and environment secrets that `ci.yml` could read once
  CI resumes (ADR 0018). Today the repo has no Actions secrets, and its one
  environment (`copilot`) has none. The guard protects future secrets.
- **Boundary 1:** PR author (possibly external) → `ci.yml` content →
  GitHub's expression evaluator. The guard is a test on the parsed YAML
  (ADR 0026) and has to read the file the way GitHub does, or reject it.
- **Boundary 2:** PR author → the guard itself (`workflow-policy.ts`, its
  tests, `repo-hygiene.test.ts`). CODEOWNERS is meant to stop one PR from
  weakening both sides at once.

## Threats (STRIDE, brief)
- **Information disclosure:** a PR adds `${{ toJSON(secrets) }}` (or a
  disguised form) to a `run:`/`env:`/`if:` and the next push run leaks the
  secrets to the log or to an attacker URL.
- **Tampering:** a PR relaxes the policy helper or its fixtures along with
  `ci.yml`, or adds a second workflow the guard never reads.
- **Denial of service (test):** a crafted `ci.yml` makes the check hang
  (ReDoS).

## Findings in the plan

| # | Severity | Location | Issue | Fix |
|---|---|---|---|---|
| M-1 | Medium | architecture.md, L-1 step 2 (span rule) | The "span ends at the last `}}` before the next `${{`" rule leaves gaps, and GitHub can evaluate text in those gaps. GitHub's runner finds the closing `}}` outside single-quoted literals, so a `${{` inside a literal doesn't start a new expression. Example: `${{ contains('}}', 'x') \|\| toJSON(secrets) \|\| '${{' }}`. GitHub evaluates it as one expression and returns `toJSON(secrets)`. The planned spans are ` contains('` and `' `, so `secrets` sits in the gap and passes (reproduced with a model of the planned algorithm). Realistic impact is limited because no secrets exist today and the reference shows in a diff. | R1: drop span-end matching and scan from the first `${{` to the end of the scalar. |
| M-2 | Medium | architecture.md, L-2 and Docs | CODEOWNERS does nothing on its own. `main` has **no branch protection at all** (`GET .../branches/main/protection` returns 404, and there are no rulesets). Until the owner turns protection on, CODEOWNERS only requests a review, and one PR can still change both `ci.yml` and the guard. A single docs sentence can easily be missed. | R6 (docs content). The orchestrator lists the manual step as an owner action at Gate 3 (or a follow-up issue). |
| L-1 | Low | architecture.md, L-1 step 3 (regex flags) | `/…/i` without `u` does not fold U+017F `ſ` (long s) to `s`. GitHub's expression engine is .NET and looks up contexts case-insensitively, and invariant upper-casing maps `ſ` to `S`, so `${{ ſecrets.X }}` (written as `"ſecrets"` in a double-quoted scalar) may reach the secrets context. Not confirmed against GitHub, but cheap to close. | R3 |
| L-2 | Low | Scope (spec: out of scope) | The policy only reads `ci.yml`. A PR that adds `.github/workflows/other.yml` (for example with `pull_request_target` and `secrets`) is never checked. CODEOWNERS on `/.github/workflows/` covers it only once M-2 is resolved. | Follow-up: a repo-hygiene test that `.github/workflows/` holds only `ci.yml`, or run the policy on every workflow file. |
| L-3 | Low | architecture.md, CODEOWNERS list | The test wiring can silently drop the guard: a PR can exclude the two test files in `apps/sync-server/vitest.config.*` or change the `test` script in `apps/sync-server/package.json`. The list also leaves out `/.github/` outside `workflows/` (local actions, future dependabot config). | Optional: use `/.github/` instead of `/.github/workflows/` and add the vitest config. Not required for this issue. |

### Checked and fine
- **Keys versus values:** yaml's `visit` visits pair keys as well as values,
  and C3 already forces every key to be a plain string scalar. Keys are
  covered.
- **YAML encodings:** the plan scans parsed values, so escapes in
  double-quoted scalars, `''` in single-quoted ones, and block or folded
  scalars are all decoded before the scan. C3 already rejects aliases,
  anchors, tags and merge keys, so no reference can hide behind an alias.
- **Places GitHub evaluates without `${{ }}`:** only `if:`
  (`jobs.<id>.if` and `jobs.<id>.steps[*].if`). Everything else
  (`run-name`, `env`, `with`, `concurrency`, `strategy`, `container`,
  `continue-on-error`, `timeout-minutes`, …) needs `${{ }}`, and those
  scalars are covered once R1 is in place. The plan's "any `if` key at any
  depth" rule covers both levels. R2 hardens it further.
- **Case:** context names are case-insensitive in GitHub. `/i` covers ASCII,
  and R3 covers Unicode folding. The `${{` delimiter is not case-dependent.
- **Lookarounds:** `[A-Za-z0-9_-]` matches GitHub's identifier characters,
  so `env.my_secrets_dir` and `steps.secrets-check` stay allowed. Anything
  else next to the word (`.`, `(`, `[`, `!`, spaces, non-ASCII letters)
  fails closed.
- **No other path to the secrets context:** the expression language has no
  string escapes and no way to build an identifier at run time. Job-level
  `secrets:`/`uses:` are already forbidden (A1). Composite actions can't
  read `secrets`.
- **ReDoS:** `indexOf` plus a fixed literal with single-character
  lookarounds and no quantifiers, so the scan is linear. Parse cost is bound
  by the file size.
- **Committed `ci.yml`:** the word `secret` appears only in comments (not
  scalars) and the only expression is `${{ github.ref }}`. The paused file
  and its active form both still pass.
- **CODEOWNERS syntax:** a leading `/` anchors the path at the repo root.
  `/.github/workflows/` matches that directory recursively. File paths
  match exactly. With no catch-all rule, there is no last-match-wins
  ordering problem. `.github/CODEOWNERS` takes precedence over root or
  `docs/` copies, and GitHub reads it from the PR's **base** branch, so a PR
  can't edit its own CODEOWNERS to escape review. `@MosheRW` is the repo
  owner (user account, public repo), so the handle is valid and has write
  access.

## Required controls (part of the plan)
- **R1 (fixes M-1): no span-end logic.** For every string scalar (key or
  value) that contains `${{`, run the token check on the text from the
  **first** `${{` to the **end of the scalar**, or on the whole scalar.
  Don't look for `}}` to decide what to scan. An `unterminated '${{'`
  violation can stay as an extra signal, but nothing may depend on it.
  Add fixtures:
  - `${{ contains('}}', 'x') || toJSON(secrets) || '${{' }}`
  - `${{ format('${{', secrets) }}`
  - `${{ github.ref }} ${{ toJSON(secrets) }}` (second expression in a scalar)
- **R2: `if` keys.** Match the key case-insensitively (`/^if$/i`) at any
  depth and scan its whole value. If the value is not a string scalar,
  either scan every scalar under it or report a violation. Add a
  **job-level** `if: secrets.X != ''` fixture. The plan lists only the
  step-level one.
- **R3 (fixes L-1): Unicode case folding.** Use the flags `iu` on the token
  regex, or report any non-ASCII character in scanned expression text as a
  violation. Add a fixture with `"${{ ſecrets.X }}"` in a double-quoted
  scalar, built with `BS` like the existing escape fixture.
- **R4: stay linear.** No regex with nested or overlapping quantifiers over
  scalar text, and no rescanning from every `${{`. Keep the planned ~100k
  character fixture, and also run it with `${{` repeated and no `}}`.
- **R5: CODEOWNERS validity.** After pushing, run
  `gh api "repos/MosheRW/sync-system/codeowners/errors?ref=test/134-secrets-context-codeowners"`
  and expect `{"errors":[]}`. Record the result in the PR.
- **R6 (for M-2): docs content.** The `docs/conventions.md` note must say:
  1. `main` currently has no branch protection.
  2. CODEOWNERS is enforced only when a branch protection rule or ruleset on
     `main` has both "Require a pull request before merging" and "Require
     review from Code Owners".
  3. All agents use the owner's account, and GitHub won't let a PR author
     approve their own PR. The owner's own PRs therefore need the admin
     bypass, which "Do not allow bypassing" turns off. The rule mainly
     guards PRs from other accounts.

## What code mode will check
- `secretsContextViolations` follows R1 to R4. Every fixture above and in
  the architecture test plan is present and fails, including the job-level
  `if`, the `ſ` and the gap cases.
- The allowed cases still pass (`/run/secrets/x`, `env.my_secrets_dir`,
  `steps.secrets-check…`), as do the committed `ci.yml` and `toActive(ci.yml)`.
- `workflowPolicyViolations` calls C9 on every path that reaches a parsed
  document, with no early return that skips it.
- `repo-hygiene.test.ts` is unchanged, or only gains checks.
- `.github/CODEOWNERS` has exactly the planned paths and owner, and R5
  returns no errors.
- The `docs/conventions.md` note covers R6.
- Gitleaks, semgrep (changed files) and `npm audit` (high) on the PR range.
