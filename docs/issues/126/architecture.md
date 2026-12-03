# Architecture: #126 test(server): close the last gaps in the operator-guide secret check

Path: fast. Spec: [spec.md](spec.md).

## Repo layout
Single repo with pnpm workspaces. This issue touches only `apps/sync-server` (its
test suite). No submodules and no linked repos. Checks run locally (ADR 0018: CI
does not run on PR branches):
`pnpm --filter sync-server test`, `pnpm --filter sync-server typecheck`, and
`pnpm lint` at the root (prettier).

## Decisions
Decisions: none open. This is a test-only change, so no ADR.

## Approach
All three gaps get fixed. None is recorded as an accepted gap. Each fix is a small,
local change to the helpers just above `describe('operator guide passes secrets
safely (#51)')`. No new parser.

- **N1, `\` glued to a safe value.** In `SAFE_SECRET_VALUE.shell`, a trailing `\`
  ends the value only when a blank comes before it. Change the lookahead from
  `[ \t]*(?:$|&&|\|\|?|;|\)|\\$)` to `[ \t]*(?:$|…)` plus a separate
  `|[ \t]+\\$` branch. `${X} \` + newline still starts a new word and passes. Both
  `${X}\` + newline + `abc` (joined by the shell into `${X}abc`) and
  `"$(openssl rand -base64 32)"\` are rejected.
  *Rejected alternative:* joining `\`+newline in `literalSecrets` before matching.
  That moves line starts, so a YAML line after a continued shell line would be read
  in the wrong context and the `^` anchors would change meaning.
- **N2, `&` and backtick lead-ins.** In `SECRET_ASSIGNMENT`'s `lead` group, change
  `&&` to `&&?` and add `` ` ``. For symmetry, `SAFE_SECRET_VALUE.shell` also
  accepts a single `&` (`&&` becomes `&&?`) and `` ` `` as value terminators. In the
  shell both end the assignment word, so `x&TOKEN_SECRET=${X}` and
  `` `TOKEN_SECRET=${X}` `` stay ok. A glued literal after the safe token is still
  flagged.
- **N3a, comment or blank lines inside a continued `ENV`/`ARG`.** In
  `secretInImage`, Docker's own rule is applied before the existing join, as a
  plain line loop with no regex quantifier nesting. Walk the lines. While the last
  kept line ends in `\` (optionally followed by blanks), drop any line that matches
  `/^[ \t]*(?:#|$)/`. A dropped line does not change the "continued" state. Then
  join as today. `# ENV TOKEN_SECRET=abc` on its own line (not continued) still
  passes.
  *Rejected alternative:* one regex `\\[ \t]*\n(?:[ \t]*(?:#[^\n]*)?\n)*`. Each
  repetition is anchored on `\n` and runs in linear time, but it is a nested
  quantifier, which AC4 forbids outright.
- **N3b, `;` inside the openssl token.** In `SAFE_VALUE_TOKEN`, replace the deny
  list `[^)"\n]{0,200}` in the `"$(openssl rand …)"` branch with the allow list
  `[\w -]{1,200}` (letters, digits, `_`, blank, `-`). That covers
  `-base64 32` / `-hex 32`, the only forms in the guide (line 89). It rejects
  `;`, `&`, `|`, `$`, backtick, `<`, `>`, quotes and parentheses.

JSDoc comments on each changed constant/function are updated to describe the new
rule (cite `#126 N1`/`N2`/`N3`), following the `#59 security L1/L2/L3` style
already used in the file.

## Files to create / modify
- `apps/sync-server/test/repo-hygiene.test.ts`. Edits stay between the
  `/** The bodies of every fenced code block … (#51) */` helper (around line 502)
  and the end of `describe('operator guide passes secrets safely (#51)')` (around
  line 817): `SECRET_ASSIGNMENT`, `SAFE_VALUE_TOKEN`, `SAFE_SECRET_VALUE`,
  `secretInImage`, and new samples in the self-check `it(...)`.
- `docs/issues/126/STATE.md`: status updates.

**Overlap with #134:** #134 edits the `CI workflow` describe (around line 281-350,
the `secrets.` guard at line 296) and `apps/sync-server/test/helpers/workflow-policy.ts`.
#126 must not touch those lines, the `workflow-policy` import (line 9), or that
helper file, so the two diffs don't overlap and merge cleanly in either order.

## Contracts / data model / Docker
None. Docker impact: none. No product code, no dependencies.

Docs impact: none. The test's JSDoc is the record of the rules. The operator
guide does not change (out of scope, and it must still pass as it is).

## Risks / edge cases
- **False positives on the real guide.** The new `&` lead-in, the stricter `\`
  rule and the openssl allow list must still accept every code block in
  `docs/operator-guide.md`. Checked while planning: line 89
  `TOKEN_SECRET="$(openssl rand -base64 32)" \` has a blank before `\`, and no block
  has `&NAME` or a backtick before a secret name. The engineer confirms this by
  running the suite.
- **ReDoS (AC4).** The new pieces are single bounded classes (`[\w -]{1,200}`) or
  alternatives inside a sticky lookahead (`[ \t]*…|[ \t]+\\$`), each tried once at a
  fixed index. No quantified group contains another quantifier. The existing
  `manyKeys` timing assertion must still pass, and one more timing sample is added:
  a line with many `&TOKEN_SECRET=${x}` (see test plan).
- **Known residual, not in N1-N3 and left out of scope:** the Dockerfile
  `# escape=` parser directive (a backtick continuation character) is not modelled.
  It is noted in the `secretInImage` JSDoc as an accepted gap.

## Security-sensitive areas
Security-sensitive: yes
- Secret-detection guard in `apps/sync-server/test/repo-hygiene.test.ts`
  (`SECRET_ASSIGNMENT`, `SAFE_VALUE_TOKEN`, `SAFE_SECRET_VALUE`, `secretInImage`).
  A change that makes the guard weaker would let a literal `TOKEN_SECRET`,
  `TOKEN_SECRET_PREVIOUS` or `REDIS_URL` into the operator guide unnoticed. The new
  regexes also have to stay free of ReDoS.

## Implementer model
Implementer model: opus
Reason: security-sensitive regex work with a ReDoS constraint. (Sonnet quota is
also exhausted until 2026-12-02 17:00 Asia/Jerusalem.)

## Test plan (all in the self-check `it`, plus the existing guide checks)
| AC | Samples |
|----|---------|
| AC1/AC2 N1 | `literalSecrets` bad, for each of the three names: `NAME=${NAME}\` + `\n` + `abc`; also `NAME="$(openssl rand -base64 32)"\` + `\n` + `abc` and `NAME="$$(cat /run/secrets/s)"\` + `\n` + `abc` (one name each is enough for the token variants) |
| AC1/AC2 N2 | bad: `x&TOKEN_SECRET=abc`, `x&TOKEN_SECRET_PREVIOUS=abc`, `x&REDIS_URL=redis://:pw@redis`, `` `TOKEN_SECRET=abc` ``, `` `TOKEN_SECRET_PREVIOUS=abc` ``, `` `REDIS_URL=redis://:pw@redis` ``, `x&TOKEN_SECRET=${TOKEN_SECRET}abc` |
| AC1/AC2 N3a | `secretInImage` bad, one per name: `ENV A=1 \\\n# note\n    TOKEN_SECRET=x`, `ARG A \\\n\n    TOKEN_SECRET_PREVIOUS`, `ENV A=1 \\\n  # c \\\n\n    REDIS_URL=x` (also with `\r\n`) |
| AC1/AC2 N3b | `literalSecrets` bad, one per name: `NAME="$(openssl rand -base64 32; echo abc)"`, plus `&& echo abc` and `$(echo abc)` variants inside the token for one name |
| AC3 ok | all existing ok samples unchanged; new ok: `TOKEN_SECRET=${TOKEN_SECRET} \` (blank before `\`), `x&TOKEN_SECRET=${TOKEN_SECRET}`, `` `TOKEN_SECRET=${TOKEN_SECRET}` ``, `TOKEN_SECRET="$(openssl rand -hex 32)"`, `secretInImage` ok: `ENV A=1 \\\n# note\n    TOKEN_SECRET_FILE=/run/secrets/s`, and a non-continued `# ENV TOKEN_SECRET=abc` (already present). The two guide checks (`passes no secret …`, `sets no secret …`) still pass |
| AC4 | review: no quantified group contains another quantifier. Timing: `'x' + '&TOKEN_SECRET=${x}'.repeat(30_000)` returns `[]` within the existing 2 s budget, and `'TOKEN_SECRET="$(openssl rand ' + ' '.repeat(100_000)` finishes fast and is flagged |

Commands: `pnpm --filter sync-server test -- repo-hygiene`, then the full
`pnpm --filter sync-server test`, `pnpm --filter sync-server typecheck`, and
`pnpm lint`.

## Implementation chunks
1. `test(server): reject a value glued to a trailing backslash (#126 N1)`
2. `test(server): treat single & and backticks as assignment lead-ins (#126 N2)`
3. `test(server): skip comment and blank lines in continued ENV/ARG (#126 N3)`
4. `test(server): allow only plain flags in the openssl rand token (#126 N3)`

Each chunk adds its own bad/ok samples, so every commit is green on its own. No
docs chunk (Docs impact: none).
