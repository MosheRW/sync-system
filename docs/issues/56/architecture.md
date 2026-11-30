# Architecture: harden the repo-hygiene ci.yml checks (#56)

Spec: [`spec.md`](spec.md). Path: fast. Branch: `test/56-harden-ci-yml-checks`.

## Repo layout

- Layout: **monorepo** (pnpm workspaces `apps/*`, `packages/*`; no
  submodules).
- Touched package: `apps/sync-server` (tests only), plus
  `docs/decisions/0026-*.md` and `docs/conventions.md`.
- Checks (run locally, CI is paused, #54):
  `pnpm --filter @mosherw/sync-system-server test`, `pnpm lint`,
  `pnpm typecheck`, `pnpm audit --audit-level=high`, and
  `pnpm install --frozen-lockfile` after the lockfile change.
  Known red on `main`, not ours: the release-files L11 test until PR #104
  merges.
- Parallel work: #59 also edits `repo-hygiene.test.ts` (operator-guide
  secret check), #60 edits `docs/operator-guide.md`. This plan touches only
  the ci.yml block of `repo-hygiene.test.ts` and moves the logic to a new
  file to keep the conflict surface small.

## Decisions

- **[ADR 0026](../../decisions/0026-workflow-yaml-parser.md) (Proposed):
  YAML parser or strict line scan.**
  Options: (1) strict fail-closed line scan, no dependency; (2) `yaml`
  2.9.1, exact pin, dev dependency of `apps/sync-server` (already in the
  lockfile, transitive via vite/tsx/changesets); (3) `js-yaml` 4.3.2.
  **Recommendation: 2.** Trade-off: one test-only dependency (no new
  download, never shipped) in exchange for checking what GitHub actually
  parses instead of enumerating YAML spellings, which is how L1/L2 arose.
  The plan below is written for option 2; "If option 1 is chosen" lists the
  differences.

## Approach

A pure function `workflowPolicyViolations(workflow: string): string[]` in a
new helper file returns one human-readable message per violation (`[]` when
the workflow is fine). `repo-hygiene.test.ts` asserts it returns `[]` for the
committed `ci.yml`; a new test file feeds it fixture strings for every
bypass form. `ci.yml` is not changed.

Rules in `workflowPolicyViolations` (option 2):

1. **Parse.** `parseAllDocuments(text, { version: '1.2', uniqueKeys: true,
   strict: true })`. Violation if not exactly one document, or any
   `errors`/`warnings` (covers duplicate keys such as `on:` plus `"on":`).
2. **Reject ambiguous YAML** (fail closed, `visit` over the document): any
   anchor, alias, `<<` key, explicit tag, or non-string mapping key
   (catches `true:`, the YAML 1.1 reading of `on`).
3. **Top level** is a mapping whose keys are all in
   `name, run-name, on, permissions, env, defaults, concurrency, jobs`.
4. **Triggers (L1).** `on` must exist. Normalise its value: string → `[s]`,
   sequence of strings → items, mapping → keys; anything else is a
   violation. Every trigger must be in `push, pull_request,
   workflow_dispatch`. Then the ADR 0018 state, unchanged in meaning:
   - marker `# CI paused (#54):` present → triggers exactly
     `['workflow_dispatch']`, and the commented triggers include `push` and
     `pull_request`;
   - marker absent → triggers include `push` and `pull_request`.
5. **Commented triggers** (paused state only, decides nothing about
   security): a line scan from the `on:` line to the next column-0 line
   that is non-empty and **not a comment** (fixes the early stop of L1c),
   collecting `^ {2}# ([a-z_]+):`.
6. **Permissions (L2).** Top-level `permissions` deep-equals
   `{ contents: 'read' }` (no extra scopes, not `read-all`/`write-all`, not
   missing). `jobs` is a mapping; no job mapping has a `permissions` key
   (any value, including `{}`).

`repo-hygiene.test.ts` keeps its `pull_request_target` and `secrets.` text
checks and the other CI tests unchanged; the `workflowTriggers()` function
(lines 29-48) and the trigger/permissions assertions in "runs on push and
pull_request, or is explicitly paused" (lines 313-332) are replaced by
`expect(workflowPolicyViolations(workflow)).toEqual([])`. The test title
stays.

Alternatives rejected: patching the three regexes (each new spelling is a
new bypass); `js-yaml` (no AST, can't reject anchors/tags; see ADR 0026);
changing `ci.yml` to a canonical form (out of scope).

### If option 1 (no dependency) is chosen at Gate 2

Same helper, same tests, same chunks except chunk 2 is dropped. Rules 1-2
and 6 become the strict line rules of ADR 0026 option 1: allowlisted
column-0 keys of form `^[a-z][a-z-]*:`, `on:` and `permissions:` exactly
once with nothing after the colon; inside `on:` comments at any indent are
skipped and every other line is `^  [a-z_]+:\s*$` or nested deeper; the
permissions block is exactly `  contents: read`; the word `permissions` on no
other non-comment line; and anywhere in the file no tab, quoted mapping key,
`\` escape, `? ` key, `&`/`*` anchor or alias, `---` or `%` directive.

## Files

- `apps/sync-server/test/helpers/workflow-policy.ts` (new): exports
  `workflowPolicyViolations(workflow: string): string[]` and the
  `PAUSE_MARKER` constant.
- `apps/sync-server/test/workflow-policy.test.ts` (new): fixture and
  real-file tests (test plan below).
- `apps/sync-server/test/repo-hygiene.test.ts` (modify): drop
  `workflowTriggers()`, import the helper, replace the trigger and
  permissions assertions with the one call.
- `apps/sync-server/package.json` (modify): `"yaml": "2.9.1"` in
  `devDependencies` (option 2 only).
- `pnpm-lock.yaml` (modify): importer entry for `yaml` (option 2 only,
  generated by `pnpm --filter @mosherw/sync-system-server add -D -E
  yaml@2.9.1`; no other lockfile change is acceptable).
- `docs/decisions/0026-workflow-yaml-parser.md` (modify): status
  `Accepted` with the user's choice.
- `docs/conventions.md` (modify): one sentence in the CI paragraph after
  the ADR 0018 note: the repo-hygiene test checks `ci.yml` with the
  ADR 0026 policy (parser or strict scan, as decided).

Data model changes: none. Contracts (API/realtime): none.
Docker impact: none (dev dependency only; `pnpm deploy --prod` excludes it;
the build stage's `pnpm install --frozen-lockfile` picks up the new
lockfile).
Docs impact: `docs/decisions/0026-workflow-yaml-parser.md` and
`docs/conventions.md`, both in chunk 1 (no separate docs chunk; README,
operator guide and roadmap untouched).

## Risks / edge cases

- The parser is not GitHub's. Mitigated by rule 2 (reject anchors, aliases,
  merge keys, tags, non-string keys) and by treating any warning as a
  violation. Residual: an exotic spelling both parsers accept but read
  differently; none known for plain mappings in YAML 1.2.
- `on` in YAML 1.1 is boolean `true`; `yaml` 2 with `version: '1.2'` reads
  it as the string `on`, matching GitHub. The fixture tests pin this.
- A future legitimate edit using anchors (GitHub supports them) will fail
  the test; that is intended and the message must name the rule.
- Fixtures derived from the real `ci.yml` must keep working after CI
  resumes: `toActive()` (below) must be a no-op on an already active file.
- Not covered (out of scope, possible follow-up): reusable-workflow jobs
  (`uses:` at job level with `secrets: inherit`), `env`/`run` content.
- Merge conflict with #59 in `repo-hygiene.test.ts`: limited to the import
  block and the ci.yml `describe`.

## Security

Security-sensitive: yes

- The change is the guard for CI triggers and token permissions of
  `.github/workflows/ci.yml` (`apps/sync-server/test/helpers/workflow-policy.ts`,
  `repo-hygiene.test.ts`): a gap re-opens L1 (`workflow_run`,
  `pull_request_target`-style triggers) or L2 (write scopes).
- Adds a dependency (`yaml` 2.9.1, dev only) under option 2:
  `apps/sync-server/package.json`, `pnpm-lock.yaml`.

## Implementer model

Implementer model: opus
Reason: security-sensitive guard, an open ADR with a dependency, and
fail-closed parsing rules where a missed case is the bug itself.

## Test plan

New `apps/sync-server/test/workflow-policy.test.ts`. Fixtures are small
inline YAML strings (a minimal valid workflow: `name`, marker, `on`,
`permissions`, one job), plus the real file:

| AC | Case | Expect |
| --- | --- | --- |
| committed passes | `read('.github/workflows/ci.yml')` | `[]` |
| active passes | `toActive(real)`: delete the 3 marker comment lines, uncomment `  # push:` and `  # pull_request:` (no-op if already active) | `[]` |
| active passes | inline active fixture with and without `workflow_dispatch` | `[]` |
| L1 quoted key | `  "workflow_run":` in `on:` (also `'workflow_run':`) | violation naming `workflow_run` |
| L1 space before colon | `  workflow_run :` | violation |
| L1 column-0 comment | `on:` / `  workflow_dispatch:` / `# note` / `  workflow_run:` | violation |
| L1 extra | flow form `on: [workflow_dispatch, workflow_run]`; escaped key `"workflow_run":`; duplicate `on:` + `"on":`; `pull_request_target:` | violation each |
| L2 extra scope | top-level adds `  actions: write` | violation naming `permissions` |
| L2 other forms | `permissions: write-all`; `permissions: read-all`; missing `permissions` | violation each |
| L2 job level | `permissions:` block under `jobs.check`; `permissions: {}`; escaped `"permissions":` | violation each |
| ambiguity | anchor + alias, `<<` merge key, explicit tag, second document (`---`) | violation each |
| ADR 0018 states | marker present with `push:` active; marker absent with only `workflow_dispatch` | violation each |

Every negative asserts `violations.length > 0` and that one message
contains the relevant word, so a test can't pass for the wrong reason.
Then run the full checks listed under Repo layout. Option 1 runs the same
table.

## Implementation chunks

1. `docs(adr): accept 0026 workflow-yaml-parser` (ADR status and choice,
   `docs/conventions.md` sentence)
2. `build(server): add yaml as a test-only dev dependency` (option 2 only;
   `package.json`, `pnpm-lock.yaml`)
3. `test(server): add a ci.yml policy check with bypass fixtures` (helper +
   `workflow-policy.test.ts`)
4. `test(server): check ci.yml triggers and permissions with the policy`
   (`repo-hygiene.test.ts`: remove `workflowTriggers()`, use the helper)
