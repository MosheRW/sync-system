# Architecture: #134 close secrets-context gap and add CODEOWNERS for the ci.yml guard

Path: fast. Spec: [spec.md](spec.md). Follow-up to #56 (PR #107), advisories L-1, L-2.

## Repo layout
Monorepo (pnpm workspaces, no submodules). Touches `apps/sync-server` (tests
only), `.github/` and `docs/`. Checks: `pnpm --filter sync-server test`,
`pnpm lint`, `pnpm typecheck` (root). CI is paused (ADR 0018): run the
checks locally / in the `RELEASING.md` step 2 container.

## Decisions
Decisions: none open. The new rule extends the fail-closed policy of
[ADR 0026](../../decisions/0026-workflow-yaml-parser.md) on the same parsed
AST, with no new dependency, so no ADR.

## Approach

### L-1: reject every `secrets` context reference in expressions
Add one rule (**C9: no `secrets` context**) to
`apps/sync-server/test/helpers/workflow-policy.ts`, run from
`workflowPolicyViolations` after the ambiguity check (C3), on the parsed
document, so escapes like `"\x73ecrets"` in double-quoted scalars are already
decoded:

1. Visit every scalar whose value is a string (keys and values, any depth).
2. Collect the expression texts:
   - every `${{ ... }}` span, found with an `indexOf` loop, no regex. A span
     runs from a `${{` to the **last** `}}` before the next `${{` (or the end
     of the string), so a `}}` inside a string literal can't end it early.
     A `${{` with no closing `}}` is a violation
     (`expression: unterminated '${{'`), fail closed;
   - the whole value of any `if` key (GitHub evaluates `if:` as an
     expression even without `${{ }}`).
3. In each expression text, a match of
   `/(?<![A-Za-z0-9_-])secrets(?![A-Za-z0-9_-])/i` is a violation:
   `secrets: the secrets context is not allowed in an expression ('<snippet>')`
   (snippet truncated to ~60 chars). Case-insensitive because GitHub contexts
   are. This catches `secrets.X`, `secrets['X']`, `secrets [ 'X' ]`,
   `toJSON(secrets)`, `format('{0}', secrets)`, `SECRETS.X`,
   `fromJSON(toJSON(secrets))` and any other bare reference. It also rejects
   the word inside a string literal in an expression
   (`contains(x, 'secrets')`): accepted false positive, fail closed.

ReDoS: the span search is `indexOf`; the token regex is a fixed literal with
single-character lookarounds and no quantifiers, so it is linear.

Comments are not scalars, so the existing
`# Read-only token, no secrets used anywhere ...` line in `ci.yml` keeps
passing. `run:` text outside `${{ }}` is not scanned (`/run/secrets/...`
paths in a shell step stay allowed).

`repo-hygiene.test.ts` is **not edited**: its `CI workflow` block already
asserts `workflowPolicyViolations(workflow)` is `[]`, so the committed
`ci.yml` gets the new rule automatically. The existing raw
`not.toContain('secrets.')` line stays as a cheap second layer.

Rejected: only widening the raw-text check in `repo-hygiene.test.ts` (a
regex on the file text). It misses YAML escapes and comment/scalar
boundaries, and it would edit the file #126 is editing.

### L-2: CODEOWNERS
New `.github/CODEOWNERS` (repo owner from `gh repo view --json owner`:
`MosheRW`):

```
# Changes to the CI workflow and to the test that guards it need the
# owner's review (#134). Takes effect only with "Require review from
# Code Owners" on in branch protection, a manual setting.
/.github/workflows/                               @MosheRW
/.github/CODEOWNERS                               @MosheRW
/apps/sync-server/test/helpers/workflow-policy.ts @MosheRW
/apps/sync-server/test/workflow-policy.test.ts    @MosheRW
/apps/sync-server/test/repo-hygiene.test.ts       @MosheRW
```

CODEOWNERS itself and the policy fixtures are included, else one PR could
drop an entry or a fixture unreviewed. No catch-all `*` rule (scope is the
guard only).

### Docs
`docs/conventions.md`, the GitHub CI paragraph (the one citing ADR 0018 and
0026): add that the policy also rejects the `secrets` context in any
expression, and one sentence: `.github/CODEOWNERS` assigns the workflow, the
policy helper and its tests to the owner; it only blocks merges once the
owner turns on "Require review from Code Owners" in the `main` branch
protection, a manual repo setting. No repo settings are changed.

## Files to create / modify
- `apps/sync-server/test/helpers/workflow-policy.ts`: add C9
  (`secretsContextViolations(doc)`), call it from `workflowPolicyViolations`,
  update the header doc comment.
- `apps/sync-server/test/workflow-policy.test.ts`: add a `secretsBypasses`
  fixture list (built with `variant(ACTIVE, ...)` / `variant(PAUSED, ...)`),
  add it to the `it.each` in "every bypass is a violation"; add passing
  cases.
- `.github/CODEOWNERS`: new, as above.
- `docs/conventions.md`: the CI paragraph, as above.
- `docs/issues/134/STATE.md`: status.

Data model: none. Contracts: none. Docker impact: none.
Docs impact: `docs/conventions.md` (CI paragraph).

## Overlap with #126
#126 edits only `apps/sync-server/test/repo-hygiene.test.ts` (the "operator
guide passes secrets safely (#51)" block). This plan does not touch that
file, so **no textual conflict is expected**. #126 does not touch
`workflow-policy.ts`, `workflow-policy.test.ts`, `.github/` or
`docs/conventions.md`.

## Risks / edge cases
- Expression inside a key (`"${{ secrets.X }}": y`): keys are scalars, scanned.
- Multi-line or folded scalar spanning `${{ ... }}`: the parsed value is
  scanned, so line breaks don't hide it.
- `}}` inside a string literal (`${{ format('}}', secrets) }}`): handled by
  the last-`}}` span rule; fixture below.
- Unterminated `${{`: violation (fail closed).
- False positives on the word `secrets` inside an expression string literal:
  accepted; `ci.yml` has none today.
- A future need for real secrets in `ci.yml` (e.g. a publish job) needs a
  deliberate policy change and a new ADR; this is intended.

## Security-sensitive areas
Security-sensitive: yes
- CI workflow guard (`workflow-policy.ts`) that keeps secrets out of
  `ci.yml`: a weaker rule would let a PR exfiltrate secrets once CI resumes.
- `.github/CODEOWNERS`: governs who must review changes to the guard.
- Regex in a test on repo-controlled input: must stay linear (ReDoS).

## Implementer model
Implementer model: opus
Reason: security-sensitive guard (rule forces opus); the Sonnet quota is
also exhausted until 2026-12-02 17:00 Asia/Jerusalem.

## Test plan (mapped to acceptance criteria)
AC1, new fixtures in `workflow-policy.test.ts`; each must give a violation
naming `secrets` (or `expression` for the unterminated case):
- `env: X: ${{ secrets['TOKEN'] }}` (bracket form, single and double quotes)
- `env: X: ${{ secrets [ "TOKEN" ] }}` (spaces)
- `run: echo '${{ toJSON(secrets) }}'` (whole context)
- `run: echo ${{ fromJSON(toJSON(secrets)).TOKEN }}`
- `${{ format('{0}', secrets) }}`
- `${{ SECRETS.TOKEN }}` and `${{ Secrets.TOKEN }}` (case)
- `${{ secrets.TOKEN }}` (dot form, now caught by the policy itself)
- double-quoted scalar with an escape, `"${{ ${BS}x73ecrets.TOKEN }}"` built
  with `BS`, so the decoded value is `secrets`
- literal block (`run: |`) with the reference on its second line
- expression in a key: `"${{ secrets.X }}": y` under `env`
- step `if: secrets.TOKEN != ''` (no `${{ }}`) and
  `if: ${{ toJSON(secrets) != '{}' }}`
- `${{ format('}}', secrets) }}` (early `}}` edge case)
- unterminated: `run: echo ${{ secrets.X`

Passing cases (must stay `[]`):
- committed `ci.yml` and `toActive(ci.yml)` (existing tests, unchanged)
- `PAUSED` / `ACTIVE` with `run: cat /run/secrets/x` (word outside `${{ }}`)
- `${{ github.ref }}`, `${{ env.my_secrets_dir }}`,
  `${{ steps.secrets-check.outputs.x }}` (lookarounds keep them allowed)

ReDoS: one fixture with ~100k chars of repeated `${{ ` / `secrets`-like text
completes well under the default test timeout.

AC2: `.github/CODEOWNERS` exists; manual check on the PR: GitHub's file view
of CODEOWNERS shows no errors.
AC3: `docs/conventions.md` diff contains the manual-setting note.

Run: `pnpm --filter sync-server test -- workflow-policy repo-hygiene`, then
`pnpm lint`, `pnpm typecheck`, full `pnpm test` (CI paused, ADR 0018).

## Implementation chunks
1. `test(server): reject the secrets context in ci.yml expressions`
   (`workflow-policy.ts` + fixtures in `workflow-policy.test.ts`)
2. `chore(ci): add CODEOWNERS for the workflow and its policy test`
3. `docs(conventions): note the secrets rule and the code-owner review setting`
