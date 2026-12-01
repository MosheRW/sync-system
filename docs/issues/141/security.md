# Security plan review: #141 apply the workflow policy to every workflow file

Mode: plan. Reviewed `architecture.md` (enumerate-all approach) against
`spec.md`, `apps/sync-server/test/helpers/workflow-policy.ts`,
`apps/sync-server/test/repo-hygiene.test.ts` ("CI workflow" block),
`.github/CODEOWNERS`, `.github/workflows/ci.yml` and
`docs/issues/134/security.md` (L-2 is where this issue comes from).

**Verdict: PASS.** No critical or high findings. Enumerate-all is the right
choice: it closes L-2 by checking content, not only names. The plan already
fails closed on the main risk (passing with nothing checked). The required
controls below make that binding for the implementation.

## Assets and trust boundaries
- **Asset:** the repo's GitHub Actions trust settings: which events start a
  workflow, which `GITHUB_TOKEN` scope it gets, and whether it can read repo,
  environment or Dependabot secrets.
- **Boundary:** a PR author (anyone who can open a PR, including from a
  fork) adds or changes a file under `.github/workflows/`. GitHub runs it
  based on the file's own content. The repo-hygiene test is the automated
  guard. CODEOWNERS plus the `main` ruleset is the human guard.
- **Guard of record:** `workflowPolicyViolations` (ADR 0026, #134 C1-C9),
  until now applied only to `ci.yml`.

## Threats (STRIDE, short)
| Threat | Who / how | Covered by |
|---|---|---|
| Elevation: new workflow with `pull_request_target` / `workflow_run` runs fork code with a write token and secrets | PR author adds `other.yml` | Enumerate-all + trigger allow-list (C5) |
| Information disclosure: new workflow reads `secrets.*` or `toJSON(secrets)` | PR author | C9 per file + `secrets.` string check per file |
| Elevation: wider `permissions` or job `uses:`/`secrets: inherit` | PR author | C6, A1 per file |
| Tampering with the guard: wrong path, empty list, file skipped by extension, case, symlink or subdirectory, so the check passes with nothing checked | Buggy or malicious change to the test | Fail-closed rules R1-R4 below |
| Tampering with the supply chain: unpinned third-party action in a new workflow | PR author | Line-based SHA-pin check per file (gap: M-1) |
| Elevation: fork PR code runs on a self-hosted runner | PR author sets `runs-on: self-hosted` | Not covered (L-1) |

## Fail-closed analysis of the plan
| Case | Plan behaviour | Assessment |
|---|---|---|
| Wrong `repoRoot` / dir missing | One violation, no throw | OK |
| Directory empty, or only non-workflow entries | `no workflow files found` | OK |
| `toContain('ci.yml')` in repo-hygiene | Listing must see the real file | OK, anchors the real path |
| `CI.YML`, `x.Yaml` | `/\.ya?ml$/i` includes them | OK. Over-inclusion can only add failures |
| `README.md`, `.gitkeep`, `ci.yml.bak`, `ci.yml ` (trailing space) | "only .yml and .yaml" violation | OK, strict |
| Subdirectory (`nested/x.yml`) | `not a regular file` | OK. GitHub ignores them anyway |
| Symlink `x.yml -> …` | `Dirent` from `withFileTypes` reports the link, not the target, so: violation | OK, if R1 holds (no `statSync`, which follows links) |
| Symlink checked out on Windows with `core.symlinks=false` | Becomes a regular file holding a path, which parses as a scalar: "top level must be a mapping" | OK, still fails |
| Untracked local files | Checked too | OK (stricter locally, CI sees tracked files only) |
| Unreadable file / read error | Not stated in the plan | **R2:** a violation for that file, never a skip |
| Non-UTF-8 / BOM / garbage | Parse errors (C1) become violations | OK |

## Findings in the plan
| # | Severity | Location | Issue | Fix |
|---|---|---|---|---|
| M-1 | Medium | architecture.md, "Repo-hygiene test" (pin check on every file) | The SHA-pin check is a line scan (`/^\s*-?\s*uses:/`). It misses flow style (`steps: [{ uses: some/action@v1 }]`) and quoted keys (`"uses": …`). C3 doesn't forbid either. For `ci.yml` the owner reviewed every line. A *new* workflow is exactly where an unpinned or tag-pinned third-party action would come in unnoticed. Impact is limited (read-only token, no secrets), but the action still runs arbitrary code on push to `main`, and it can write to the shared Actions cache, which a future release workflow might restore (cache poisoning). | Recommended in this issue, since it's a check in repo-hygiene, not a policy rule: walk the parsed document (`parseDocument` + `visit`) and require every `uses` key at any depth to be a string scalar matching `/^[^@\s]+@[0-9a-f]{40}$/`. Keep the line check next to it for the `# vX` comment. Otherwise, open a follow-up issue. |
| L-1 | Low | Policy rules (out of scope per spec) | The policy does not check `runs-on`. A new workflow on `pull_request` with `runs-on: self-hosted` would run fork code on a persistent machine. The repo has no self-hosted runners today (`ci.yml` uses `ubuntu-latest`), so it can't be exploited now. | Follow-up: allow-list `runs-on` to GitHub-hosted labels (`ubuntu-*`) as a policy rule. |
| L-2 | Low | architecture.md, "Future workflows" | The ADR 0018 trigger states (push + pull_request required, or the `ci.yml`-specific pause marker) now apply to every workflow. A release workflow from the release chain (#148, #146, #145, #139) will fail. The easy fix then would be to loosen the shared rules for all files. | When that happens, add a per-file policy (for example a separate, stricter-where-needed profile keyed by file name). Don't widen `TRIGGERS`/permissions globally. Note it in the conventions paragraph. |
| L-3 | Low | #134 M-2 (residual) | Re-checked today: `main` has no classic branch protection, but an active ruleset ("do not commit into main") requires a PR with `require_code_owner_review: true` and blocks force-push and deletion. With `required_approving_review_count: 0`, it's unclear whether a code owner's own PR can be merged by that owner without anyone else reviewing it. That fits a single-owner repo. The automated test stays the real guard. | None for this issue. Keep the owner action in conventions as it is. |
| L-4 | Low | Spec, out of scope | Other GitHub-run config outside `workflows/` (`.github/actions/*` composite actions, `dependabot.yml`) is still not policy-checked. A workflow that calls `./.github/actions/x` fails the pin check today (no `@sha`), so this fails closed for now. CODEOWNERS covers `/.github/`. | None now. Revisit if a composite action is ever added. |

## Required controls (part of the plan)
- **R1 Single enumeration, no link following.** `workflowDirectoryViolations`
  uses `workflowFiles` (or the same internal listing). The two must not be
  separate code paths that can drift apart. Classify with
  `readdirSync(dir, { withFileTypes: true })` and `Dirent.isFile()` only.
  No `statSync`/`existsSync` on entries, and check the entry type *before*
  the extension, so a symlink or directory named `x.yml` is a violation
  and is never read.
- **R2 Never vacuous, never skip.** Missing or unreadable dir: one violation.
  Zero workflow files: one violation. A read error on a single file: a
  violation `<name>: could not be read (<code>)`. No `try/catch` may
  `continue` past a file without adding a violation. No early `return []`
  anywhere in the directory helper.
- **R3 No filtering of policy output.** Every message from
  `workflowPolicyViolations(text)` for every file is returned with the
  `<name>: ` prefix. No dedupe, no filtering by prefix, no "first error per
  file only".
- **R4 Per-file checks can't run empty.** In repo-hygiene, every `it` that
  loops over `workflowFiles(...)` also asserts the list contains `ci.yml`
  (or is non-empty) in that same `it`, so a later refactor of the directory
  `it` can't leave the loops running over nothing. The `pull_request_target`
  and `secrets.` string checks and the pin check run for every file, with
  the file name in the assertion message.
- **R5 Rules unchanged.** `TRIGGERS`, `FORBIDDEN_JOB_KEYS`,
  `TOP_LEVEL_KEYS`, the permissions rule and `workflowPolicyViolations`
  itself are not changed (header comment only). Existing `ci.yml`
  assertions stay as they are (AC3).
- **R6 Fixtures stay out of the repo.** Temp-dir fixtures only
  (`mkdtempSync(join(tmpdir(), …))`, removed in `afterEach`). Nothing is
  written under the repo's `.github/workflows/`. Fixtures from the test plan
  are required: compliant `.yml` + `.yaml`; `pull_request_target` in
  `other.yml` with every message prefixed `other.yml: `; `contents: write`
  in `release.yaml`; `BAD.YML`; empty dir; missing dir (no throw);
  `README.md`; subdirectory; sorted output.
- **R7 Deterministic order.** Sort with the default code-unit `sort()`, not
  `localeCompare`, so the order is the same on every OS and locale.
- **R8 Mutation check recorded.** The manual check (point repo-hygiene at an
  empty dir, see it fail) is described in the PR body or the STATE.md
  deviations, not committed.

## What I will check in code mode
- R1-R8 one by one in the diff of the three test files.
- No `statSync`/`lstatSync`/`existsSync` path that skips entries, and no
  `catch` that drops a file.
- `workflowPolicyViolations` body unchanged (diff limited to the header).
- The fixture list from R6 is present and the assertions are exact, not just
  `length > 0`.
- repo-hygiene: the directory `it` asserts `[]` and `toContain('ci.yml')`;
  per-file loops are guarded (R4); the `uses.length > 0` check is kept for
  `ci.yml`.
- `docs/conventions.md` CI paragraph matches the behaviour.
- Whether M-1 was taken in this issue or became a follow-up issue.
- Scanners: gitleaks on the PR commits, semgrep on changed files, and
  `npm audit --audit-level=high` (no dependency change expected).
