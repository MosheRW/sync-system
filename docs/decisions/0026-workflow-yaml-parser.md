# 0026. Parsing ci.yml in the repo-hygiene test

- Status: Accepted (Gate 2, 2026-11-29: user chose the recommended option 2)
- Date: 2026-11-29
- Issue: #56

## Context

`apps/sync-server/test/repo-hygiene.test.ts` guards `.github/workflows/ci.yml`:
only `push`, `pull_request` and `workflow_dispatch` may trigger it (the
paused or active state of ADR 0018), and the token must be read-only. Both
checks read the file line by line with regexes, and both can be bypassed
(#56):

- L1: `workflowTriggers()` misses a trigger written as a quoted key
  (`"workflow_run":`) or with a space before the colon (`workflow_run :`),
  and a column-0 comment inside `on:` ends its scan, hiding the keys after
  it.
- L2: `/^permissions:\n {2}contents: read$/m` confirms `contents: read` but
  accepts extra top-level scopes (`actions: write`) and job-level
  `permissions:` blocks.

Each of these is valid YAML that GitHub accepts. The root cause is that a
line scan has to know every way YAML can spell a key; each missed spelling is
a bypass. Further spellings exist beyond the three reported: flow style
(`on: [workflow_dispatch, workflow_run]`), escapes in double-quoted keys
(`"workflow\x5frun":`, `"permi\x73sions":`), anchors and aliases, a
second YAML document.

Constraints: `ci.yml` itself does not change; the two ADR 0018 states must
keep passing; the paused state is recognised by comment lines (`# push:`,
`# pull_request:`), which any YAML parser drops; CI is paused (#54), so the
test is the guard of record when the workflow is edited. A new dependency
needs this ADR and a Gate 2 decision.

`yaml` (eemeli/yaml) 2.9.1 and `js-yaml` 4.3.2 are already in
`pnpm-lock.yaml` as transitive dependencies (`yaml` via vite, tsx and
changesets; `js-yaml` via eslint). With pnpm's isolated `node_modules`,
neither can be imported from `apps/sync-server` without declaring it.

## Options

### 1. Strict, fail-closed line scan (no dependency)

Keep reading lines, but reject every form the scan doesn't understand
instead of skipping it: every column-0 non-comment line must be
`^[a-z][a-z-]*:` with a key from a fixed allowlist (`name`, `run-name`,
`on`, `permissions`, `env`, `defaults`, `concurrency`, `jobs`) and `on` and
`permissions` exactly once, with nothing after the colon; inside `on:`,
comments at any indent are skipped (they don't end the block), and every
other line is `^  [a-z_]+:\s*$` or nested deeper under such a key; the
permissions block is exactly one line, `  contents: read`; the word
`permissions` appears on no other non-comment line; no tab, no quoted
mapping key, no `\` escape, no `? ` complex key, no `&`/`*` anchor or
alias, no `---` or `%` directive anywhere.

- Pros: no dependency; fails closed, so an unknown spelling is rejected
  rather than missed; same technique as today, easy to read.
- Cons: it is still a hand-written list of YAML spellings, which is how L1
  happened; each rule is another place for a gap (an escape form or a flow
  mapping nobody thought of); fail-closed rules may reject legitimate
  future edits (a quoted key or a `\` in a `run:` script) and need
  loosening by hand, which reopens the same question.

### 2. `yaml` 2.9.1 as an exact-pinned dev dependency of `apps/sync-server` (recommended)

Parse `ci.yml` with `parseAllDocuments` (YAML 1.2, `uniqueKeys: true`,
`strict: true`) and check the parsed values: exactly one document and no
errors or warnings; the `on` value (string, list or mapping, normalised to a
list of trigger names) holds only allowlisted triggers in one of the two ADR
0018 states; top-level `permissions` deep-equals `{ contents: 'read' }`; no
job has a `permissions` key. Features GitHub and the parser might read
differently are rejected outright: anchors, aliases, `<<` merge keys,
explicit tags, non-string keys. The commented `# push:` / `# pull_request:`
lines of the paused state are still found by a small line scan, which
decides nothing about security (it only confirms the resume instructions).

- Pros: quoting, escapes, flow style and spacing are resolved by the parser,
  so the check sees the keys GitHub sees instead of guessing at spellings;
  duplicate keys (`on:` plus `"on":`) are a parse error; zero runtime
  dependencies, ISC licence, ships its own types; the same version is
  already installed, so the lockfile only gains an importer entry and no
  new package is downloaded; test-only, so it is never in an image
  (`pnpm deploy --prod`) or a published package (`apps/sync-server` is
  private).
- Cons: a new direct dependency to keep current (`pnpm audit` already
  covers it as a transitive one); the parser is not GitHub's, so edge cases
  could differ (mitigated by rejecting the ambiguous features above and by
  requiring zero warnings); the paused-state comment check remains a line
  scan.

### 3. `js-yaml` 4.3.2 as a dev dependency

Same approach as option 2 with `js-yaml`.

- Pros: also already in the lockfile; widely used.
- Cons: no document/AST API, so anchors, aliases, tags and merge keys can't
  be detected and rejected, only resolved; duplicate-key and warning
  handling is coarser; needs `@types/js-yaml`, a second new dependency.
  Rejected in favour of 2.

## Decision

Accepted: **option 2** (`yaml` 2.9.1, exact pin, `devDependencies` of
`apps/sync-server`), because it removes the class of bug behind L1 and L2
(guessing how YAML spells a key) instead of adding more guesses, at the cost
of one test-only dependency that is already installed.

Numbered 0025 when proposed; renumbered to 0026 at acceptance because #41
took 0025 on `main` first.

The policy, from the #56 security review (`docs/issues/56/security.md`):

- Parse with `{ version: '1.2', uniqueKeys: true, strict: true }`: exactly
  one document whose contents are a mapping, zero errors, zero warnings.
- No `%YAML` or `%TAG` directive (a `%YAML 1.1` directive would silently
  switch `on` to boolean `true` and turn `<<` into a merge).
- On every node, keys and collections included: no tag, no anchor, no
  alias. Every mapping key is a string scalar.
- Top-level keys from `name`, `run-name`, `on`, `permissions`, `env`,
  `defaults`, `concurrency`, `jobs`; `on`, `permissions` and `jobs`
  required; `jobs` a non-empty mapping of mappings.
- Triggers from the parsed `on` only (string, sequence of strings or mapping
  keys), from `push`, `pull_request`, `workflow_dispatch`, in one of the
  two ADR 0018 states. The `# push:` / `# pull_request:` comment scan can
  only add failures.
- Top-level `permissions` is a mapping with exactly one pair,
  `contents: read`. No job has a `permissions`, `uses` or `secrets` key
  (job-level token scopes and reusable-workflow calls such as
  `secrets: inherit`; added at Gate 2, security advisory A1).

## Consequences

- `apps/sync-server/package.json` gains `"yaml": "2.9.1"` in
  `devDependencies`; `pnpm-lock.yaml` gains the importer entry.
- The ci.yml policy lives in one pure function
  (`apps/sync-server/test/helpers/workflow-policy.ts`), tested against
  fixture strings for every bypass form; `repo-hygiene.test.ts` calls it.
- Editing `ci.yml` to use anchors, aliases, merge keys, tags, a reusable
  workflow job or a job-level `permissions` block fails the test until this
  ADR is superseded.
- `docs/conventions.md` records the choice next to the ADR 0018 CI note.
