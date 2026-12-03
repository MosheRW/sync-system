# Architecture: #141 apply the workflow policy to every workflow file

Path: fast. Spec: `docs/issues/141/spec.md`. Follow-up to #134 security L-2.

## Repo layout
- Layout: `monorepo` (pnpm workspaces, no submodules). Only package touched:
  `apps/sync-server` (test code only), plus `docs/conventions.md`.
- Checks: `pnpm --filter @mosherw/sync-system-server test` (or `pnpm test`
  in `apps/sync-server`), `pnpm lint`, `pnpm typecheck` at the root.

## Decisions: none open
ADR 0026 (yaml parser) already covers how a workflow is parsed. Which files
get checked is a scope choice inside that ADR, so no new ADR is needed.

## Approach: enumerate every workflow file (chosen)
Run `workflowPolicyViolations` on every file in `.github/workflows/`, found by
listing the directory, not from a list of names.

Why this and not "fail if anything other than `ci.yml` exists":
- Both fail closed. Under enumerate-all, an extra file only passes if it meets
  the full `ci.yml` policy: `push`/`pull_request`/`workflow_dispatch` triggers
  only, `permissions` exactly `contents: read`, no job `permissions`/`uses`/
  `secrets`, no `secrets` context, no YAML tricks. A file that passes all of
  that can't get a write token or secrets.
- It scales. A future workflow (for example a release workflow from the
  release chain) that needs more than the policy allows fails the test with
  its file name. Adding it then means changing the policy on purpose in a
  CODEOWNERS-owned file. An allow-list would need its own change for every new
  file, and still wouldn't check the new file's content.
- The allow-list is rejected because it only checks names. The policy would
  still apply only to `ci.yml`, which is the gap L-2 reports.

### Helper (`apps/sync-server/test/helpers/workflow-policy.ts`)
Add two exported functions next to `workflowPolicyViolations`, which stays
unchanged (the rules don't change):

- `workflowFiles(dir: string): string[]`: names of the workflow files in
  `dir`, sorted. An entry is a workflow file if it is a regular file whose
  name ends in `.yml` or `.yaml`, matched case-insensitively
  (`/\.ya?ml$/i`).
- `workflowDirectoryViolations(dir: string): string[]`: fails closed. Each
  message starts with `<file name>: ` so a failure names the offending file.
  - `dir` missing or unreadable: one violation (no throw that some caller
    might catch and ignore).
  - Any entry that is not a regular file (a subdirectory, a symlink, from
    `readdirSync(dir, { withFileTypes: true })`, which does not follow links)
    is a violation: `<name>: not a regular file`. GitHub ignores
    subdirectories, but they don't belong there either.
  - Any regular file that doesn't end in `.yml`/`.yaml` is a violation:
    `<name>: only .yml and .yaml files may be in .github/workflows`. Strict
    on purpose, and nothing like that is there today.
  - No workflow files at all is a violation:
    `no workflow files found in <dir>`. Without it, a wrong path would pass
    with nothing checked.
  - Every workflow file: read as UTF-8, `workflowPolicyViolations(text)`,
    each message prefixed with `<name>: `.
  - Sorted, so the output is the same on every run and OS.

### Repo-hygiene test (`apps/sync-server/test/repo-hygiene.test.ts`)
In the "CI workflow" block (line ~281):
- Add `it('runs the workflow policy on every .github/workflows file (#141)')`:
  `expect(workflowDirectoryViolations(join(repoRoot, '.github/workflows'))).toEqual([])`
  and `expect(workflowFiles(...)).toContain('ci.yml')`, so the listing
  really sees the real file.
- Run the two existing string checks (`not.toContain('pull_request_target')`,
  `not.toContain('secrets.')`) and the action SHA-pin check on **every** file
  from `workflowFiles`, with the file name as the assertion message. The
  `uses.length > 0` requirement stays for `ci.yml` only (another workflow may
  have no `uses:` lines).
- The `ci.yml`-specific assertions (Redis, compose files, step order, and the
  existing `workflowPolicyViolations(ci.yml)` call) stay unchanged (AC3).

### Fixture tests (`apps/sync-server/test/workflow-policy.test.ts`)
New `describe('workflow policy: every file in the workflows directory (#141)')`
using a temp dir (`mkdtempSync(join(tmpdir(), 'workflow-policy-'))`, removed
in `afterEach` with `rmSync(..., { recursive: true, force: true })`), with
the existing `ACTIVE`/`PAUSED` baselines as compliant content.

## Files to modify
- `apps/sync-server/test/helpers/workflow-policy.ts`: add `workflowFiles`
  and `workflowDirectoryViolations`, and a header line about #141.
- `apps/sync-server/test/workflow-policy.test.ts`: temp-dir tests for the
  directory check.
- `apps/sync-server/test/repo-hygiene.test.ts`: run the directory check and
  the per-file string and pin checks on every workflow file.
- `docs/conventions.md`: the CI paragraph says the test checks every
  `.github/workflows/*.yml|*.yaml` file, not only `ci.yml`.

Not touched: `.github/workflows/ci.yml`, `.github/CODEOWNERS` (already covers
`/.github/` and all three test files), `docs/roadmap.md`, `RELEASING.md`,
`release-files.test.ts`.

## Data model / contracts
None. No schema, no endpoints, no messages, no dependencies (`node:fs`,
`node:os`, `node:path` only; `yaml` is already a dev dependency).

## Docker impact: none

## Docs impact
- `docs/conventions.md`: CI paragraph (lines ~22-37): "The test parses
  `ci.yml`" becomes "every workflow file under `.github/workflows/`
  (`.yml`/`.yaml`), and fails if the directory holds anything else or no
  workflow at all (#141)". ADR 0026 is accepted and stays as it is.

## Risks / edge cases
- **Vacuous pass** (main risk): a wrong path or an empty listing would drop
  the guard silently. Covered by the "no workflow files" violation, the
  missing-dir violation, and `toContain('ci.yml')` in repo-hygiene.
- **Case**: `CI.YML` on a case-insensitive FS (Windows, macOS) is still
  checked (`/i` match).
- **Symlinks**: rejected via `Dirent` type; not covered by a fixture test
  (Windows needs extra privileges to create them). The subdirectory fixture
  covers the same "not a regular file" path.
- **Untracked local files**: the filesystem listing also sees untracked
  files in a dev checkout. That is fail-closed and fine; CI sees only
  tracked files.
- **Future workflows**: a legit release workflow will fail this test until
  the policy is extended on purpose. That is the intended behaviour, and the
  failure names the file.
- **Message prefix**: `workflowPolicyViolations` messages are unchanged;
  only the directory helper adds the prefix, so existing tests keep their
  exact expectations.

## Security
Security-sensitive: yes
- Area: the CI workflow policy guard (`workflow-policy.ts`,
  `repo-hygiene.test.ts`). It is the guard of record for what a workflow may
  trigger on and which token and secrets it may get (ADR 0018, ADR 0026,
  #134). This change widens its coverage. A bug that makes it pass with
  nothing checked would silently remove the guard from `ci.yml` too.
  Secrets/config category: it decides whether a workflow can reach repo
  secrets or a write token.
- No auth, endpoints, user data, crypto or dependency changes.

## Implementer model
Implementer model: opus
Reason: `Security-sensitive: yes` (fail-closed guard, where a vacuous-pass bug
would remove the control), so Sonnet is ruled out, even though the change is
small and follows `workflow-policy.ts`.

## Test plan
| AC | Test |
|---|---|
| AC1 | repo-hygiene: `workflowDirectoryViolations(.github/workflows)` is `[]`; listing is from `readdirSync`, no hard-coded names. Fixture: two compliant files (`ci.yml` + `extra.yaml`) give `[]`. |
| AC2 | Fixture: `ci.yml` (ACTIVE) + `other.yml` whose `on:` has `pull_request_target` gives violations that all start with `other.yml: `, one of them names `pull_request_target`; none for `ci.yml`. Second fixture: `release.yaml` with `permissions: { contents: write }` gives a `release.yaml: permissions...` violation. |
| AC3 | Existing "CI workflow" `it` blocks unchanged and passing; the new `it` asserts `workflowFiles` contains `ci.yml`. Full `workflow-policy.test.ts` suite still green. |
| AC4 | Fixtures: a non-compliant `.yml` file and a non-compliant `.yaml` file are each reported; `BAD.YML` (upper case) is reported. |
| Fail-closed | Fixtures: empty dir gives `no workflow files found`; missing dir gives one violation, no throw; `README.md` in the dir is a violation naming it; a subdirectory `nested/` is `nested: not a regular file`; output is sorted (two bad files return in name order). |

Run: `pnpm --filter @mosherw/sync-system-server test -- workflow-policy repo-hygiene`,
then the full `pnpm lint`, `pnpm typecheck`, `pnpm test`. Manual mutation check
(not committed): temporarily point repo-hygiene at an empty dir and confirm it
fails.

## Implementation chunks
1. `test(server): add workflow directory check to the policy helper`:
   `workflow-policy.ts` (`workflowFiles`, `workflowDirectoryViolations`) +
   the temp-dir tests in `workflow-policy.test.ts`.
2. `test(server): run the workflow policy on every workflow file`:
   `repo-hygiene.test.ts` (directory check, per-file string and pin checks).
3. `docs(conventions): note the workflow policy covers every workflow file`:
   `docs/conventions.md`.
