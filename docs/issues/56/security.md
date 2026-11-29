# Security review (plan): #56 harden the repo-hygiene ci.yml checks

Reviewed: [`architecture.md`](architecture.md), [ADR 0025](../../decisions/0025-workflow-yaml-parser.md)
(Proposed), [`spec.md`](spec.md), `.github/workflows/ci.yml`,
`apps/sync-server/test/repo-hygiene.test.ts` (lines 29-48, 313-332),
`pnpm-lock.yaml`. Round 1. Verdict: **PASS** (no critical or high finding).

The behaviour claims below for `yaml` 2.9.1 were checked against the copy
already installed in the main checkout (throwaway script outside the repo,
options `{ version: '1.2', uniqueKeys: true, strict: true }`).

## Assets and trust boundaries

- **Asset:** what `.github/workflows/ci.yml` allows: which events start it
  (L1: `workflow_run`, `pull_request_target` and similar run with secrets
  or a write token on untrusted code) and the `GITHUB_TOKEN` scopes (L2).
- **Boundary:** a change to `ci.yml` in a PR (contributor, or a maintainer's
  own mistake) against the repo-hygiene test. CI is paused (#54), so the
  test, run locally and at review time, is the guard of record.
- **Not a boundary:** the test lives in the same repo, so a PR can weaken
  the test and the workflow together. The guard catches mistakes and
  overlooked spellings. A reviewer who reads the diff is still the control
  against a deliberate change (see A4).

## Threats (STRIDE, short)

| Threat | Who / how | Planned control |
| --- | --- | --- |
| Elevation (L1) | A PR adds a trigger the old line scan can't see: quoted key, space before the colon, after a column-0 comment, flow style, an escape, a duplicate `on`, a second document, an alias, YAML 1.1 `on` | Parser (option 2) or strict fail-closed scan (option 1), trigger allowlist |
| Elevation (L2) | A PR widens the token: extra top-level scope, `write-all`, a job-level `permissions` block, a duplicate `permissions` key | `permissions` must equal `{ contents: read }`, and no job may have a `permissions` key |
| Tampering (parser differential) | A spelling that the test parser and GitHub read differently | Reject anchors, aliases, merge keys, tags and non-string keys, and treat any parser warning as a violation |
| Supply chain (option 2) | A malicious or vulnerable `yaml` release | Exact pin to the version already in the lockfile, dev only, never shipped |

## Findings in the plan

No critical or high finding. The plan is fail-closed in structure: every
spelling the parser can't resolve to a plain string key is rejected, and the
allowlists (top-level keys, triggers) reject anything unknown. The findings
below are gaps in the details that the engineer must close (see "Required
controls").

| # | Severity | Location | Issue | Fix |
| --- | --- | --- | --- | --- |
| M1 | Medium | architecture.md rules 1-2; ADR 0025 option 2 | **A `%YAML 1.1` directive overrides `version: '1.2'` silently** (checked: no error, no warning). `on:` then parses as boolean `true` and `<<: {...}` is merged in silently, with a merge-key node whose `value` is a JS `Symbol`, not the string `'<<'`. Rule 2 catches this only if the non-string-key check is literally "key is a `Scalar` and `typeof key.value === 'string'`". A `<<` check written as `key.value === '<<'`, or a key check that `String()`s the value, lets a 1.1-mode file through with the merged keys. | Reject any `%YAML` or `%TAG` directive (`/^%/m` on the raw text, or `doc.directives.yaml.explicit` / non-default `doc.directives.tags`). Implement the key rule as `isScalar(key) && typeof key.value === 'string'`. Fixtures: `%YAML 1.1` + `---` + `on:`; `%YAML 1.1` + `<<` merge into the top level. |
| M2 | Medium | architecture.md test plan rows "L1 extra" and "L2 job level"; ADR 0025 Context | **The "escaped key" fixtures contain no escape.** They read `"workflow_run":` and `"permissions":`, the same as the quoted-key case (the backslash was lost). As written, escape handling is untested, and under option 1 the "no `\`" rule has no fixture. | Use `"workflow_run":` and `"permissions":` (checked: `yaml` resolves the first to `workflow_run`). In TS write them so the fixture holds a literal backslash (`String.raw` or `\\`), and assert `fixture.includes('\\')` so the test can't pass on an escape-free string. |
| M3 | Medium | architecture.md "If option 1"; ADR 0025 option 1 | **Option 1's `on:` rule is under-specified on indentation.** "every other line is `^  [a-z_]+:\s*$` or nested deeper under such a key" doesn't say what happens to a 1-space line, or to a block whose first child is at 4 spaces with no 2-space parent. YAML takes the first child's indent as the mapping's (checked: `on:` / ` workflow_run:` / ` workflow_dispatch:` parses as two triggers). If "nested deeper" is read loosely, that's an L1 bypass. Only applies if option 1 is chosen. | Option 1: in the `on:` and `permissions:` blocks, each non-blank, non-comment line must be either the 2-space key form, or deeper than 2 spaces **and** after a 2-space key in the same block. Anything else is a violation. Add 1-space and 4-space fixtures to the table (option 2 passes them anyway). |
| L1 | Low | architecture.md rule 6 | "no job mapping has a `permissions` key" doesn't say what happens to a job value that isn't a mapping, or to `jobs` missing or not a mapping. A lax reading skips non-mapping jobs. | Violation if `jobs` is not a non-empty mapping or any job value is not a mapping. One fixture. |
| L2 | Low | architecture.md rule 6 | "deep-equals `{ contents: 'read' }`": a loose deep-equal (vitest-style `toEqual`, which ignores `undefined` properties, or a helper that drops `null`) could accept `permissions:` / `  contents: read` / `  actions:` (null value). | Check the AST: `permissions` is a `YAMLMap` with exactly one pair, key the string `contents` and value the string scalar `read`. Fixture with a null-valued extra scope. |
| L3 | Low | architecture.md rule 2 | Tags and anchors can sit on collections and keys as well as on scalar values (checked: `permissions: !!map {contents: read}` has the tag on the map, with no warning). A visitor that only checks `Scalar` values misses them. | Visit every node (`visit(doc, (key, node) => …)`): violation on `node.tag`, `node.anchor` or `isAlias(node)`, for keys and collections too. Fixtures: tag on a map, anchor on a sequence item. |

### Fixture coverage against the requested bypass forms

| Form | In plan | Gap |
| --- | --- | --- |
| Quoted keys (`"…"`, `'…'`) | yes | none |
| Space before colon | yes | none |
| Column-0 comment inside `on:` | yes | add the same inside `permissions:` (`# x` then `  actions: write`; checked: the parser sees `actions: write`) |
| Flow style | `on: [..]` only | add `on: {workflow_dispatch: , workflow_run: }`, `permissions: {contents: read, actions: write}`, and a passing `permissions: {contents: read}` (proves equivalent spellings pass) |
| Escapes | listed, but no escape in it | M2 |
| Duplicates | `on` + `"on"` | add duplicate `permissions` (second one `write-all`; checked: `DUPLICATE_KEY` error) |
| Anchors / aliases / merge keys / tags | yes | add `%YAML 1.1` (M1), a tag on a collection (L3), a local tag `!foo` (checked: gives a warning) |
| Multi-document | `---` | none (an empty file or zero documents must also be a violation) |
| Non-string keys | rule only | add `true:` (YAML 1.1 `on`) and a complex key `? [a]` |
| Job-level permissions incl. `{}` | yes | add a job value that isn't a mapping (L1) |
| `write-all` / `read-all` / missing | yes | add `contents: write` (the most obvious one) and a null-valued extra scope (L2) |
| `pull_request_target` | block form | add the string form `on: pull_request_target` and the list form `on: [push, pull_request_target]` |
| Unknown top-level key | rule only | add `On:` (case differs) |

## Options in ADR 0025 (security view)

**Option 2 (`yaml` 2.9.1, exact pin, dev dependency): recommended, agree.**
It removes the class of bug: every quoting, escape, flow and spacing form
resolves to the key GitHub sees, and duplicates are a hard error. Dependency
risk is **low**: same version and integrity hash already in `pnpm-lock.yaml`
(`yaml@2.9.1`, no new download), zero runtime dependencies, ISC licence,
imported only by a test, never in the image (`pnpm deploy --prod`) or a
published package. The only known advisory for `yaml` 2.x (CVE-2023-2251,
DoS on malformed input) affects versions below 2.2.2. A DoS in a test parser
would not matter here anyway. The residual risk is the parser differential,
and M1 and L3 close the parts of it that are known. The exact pin is
stricter than the caret ranges the other devDependencies use, which is
right for a parser that guards security. `hasBin: true` only adds a `yaml`
CLI to `apps/sync-server/node_modules/.bin`, which is harmless.

**Option 1 (strict line scan, no dependency): acceptable, with more
residual risk.** It is fail-closed in principle (reject what it doesn't
understand), but the rules are again a hand-written model of YAML, and M3
shows how one loosely worded rule becomes a bypass. If the user picks it,
M3 is required and the full fixture table above must run unchanged. A
passing table is the evidence that the rules are tight. Expect false
positives on legitimate future edits (any `\`, quoted key or `---` anywhere
in the file, including `run:` scripts).

**Option 3 (`js-yaml`): agree rejected.** It has no AST, so anchors, tags
and merge keys can only be resolved, not rejected, and it needs a second
new package (`@types/js-yaml`).

## Required controls (part of the plan)

1. **C1** Parse with `{ version: '1.2', uniqueKeys: true, strict: true }`.
   Exactly one document, `contents` a `YAMLMap`, zero `errors`, zero
   `warnings`.
2. **C2** Reject `%YAML` and `%TAG` directives (M1).
3. **C3** Over every node, keys and collections included: no tag, no
   anchor, no alias. Every mapping key is a `Scalar` with
   `typeof value === 'string'`, so 1.1 booleans, merge-key `Symbol`s,
   `null` and collection keys are all violations (M1, L3).
4. **C4** Top-level keys only from the allowlist. `on` and `permissions`
   are required, and `jobs` is a non-empty mapping whose values are all
   mappings (L1).
5. **C5** Triggers come from the parsed `on` only (string, sequence of
   string scalars, or mapping keys). Any other shape is a violation. Allowlist
   `push`, `pull_request`, `workflow_dispatch`. ADR 0018 states as planned.
   The commented-trigger line scan may only add failures, never accept
   anything.
6. **C6** `permissions` is a `YAMLMap` with exactly one pair,
   `contents` → string `read`, checked on the AST, not with a loose
   deep-equal (L2). No job has a `permissions` key, whatever its value.
7. **C7** The helper never returns `[]` on a path it didn't fully check: a
   parse failure or unexpected shape produces a violation message (throwing
   also fails closed, but messages are preferred).
8. **C8** Fixtures: the architecture.md table plus every gap in "Fixture
   coverage" above, with real escapes (M2). Each negative fixture is the
   passing baseline with one change, the baseline itself is asserted to
   pass, and each negative asserts a message naming the rule.
9. **C9** Option 2 only: `"yaml": "2.9.1"` exact in
   `apps/sync-server/package.json` `devDependencies`. The lockfile diff is
   only the `apps/sync-server` importer entry (no change to the
   `yaml@2.9.1` resolution or integrity, no other package).
   `pnpm install --frozen-lockfile` and `pnpm audit --audit-level=high`
   pass.
10. **C10** Option 1 only: the M3 indentation rule, plus the 1-space and
    4-space fixtures.
11. **C11** Keep the existing `pull_request_target` and `secrets.` text
    checks in `repo-hygiene.test.ts`, and make no change to `ci.yml`.

## Advisories (medium/low, not blocking)

- **A1 (Low)** Reusable-workflow jobs (`jobs.<id>.uses` with
  `secrets: inherit`) get past the "no secrets" intent: the text check
  only looks for `secrets.`. The plan puts this out of scope. A cheap
  extension would be a violation for any job key `uses` or `secrets`.
  Otherwise, follow-up issue.
- **A2 (Low)** The guard is a test that a PR can edit too. If not already in
  place, CODEOWNERS / required review on `.github/workflows/**` and
  `apps/sync-server/test/helpers/workflow-policy.ts` is the control against
  a deliberate change.
- **A3 (Low)** Line endings: the marker check and the commented-trigger scan
  must split on `\r?\n` (a CRLF checkout on Windows), as the current code
  does.

## What I will check in code mode

- C1-C11 are implemented, each with its fixture. I will run every bypass
  form from the coverage table against the helper myself.
- The escape fixtures contain a literal backslash (M2), and the `%YAML 1.1`
  fixtures fail for the right reason (M1).
- `git diff` of `pnpm-lock.yaml` is the importer entry only (C9), and
  `pnpm audit --audit-level=high` is clean.
- The `yaml` import exists only under `apps/sync-server/test/`, and nothing
  under `src/` or the Dockerfile picks it up.
- `ci.yml` is unchanged. The committed (paused) file and `toActive()` of it
  both pass.
- gitleaks and semgrep on the changed files, if installed.
