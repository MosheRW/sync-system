# Architecture: #59 close remaining gaps in the operator-guide secret check

Path: fast. Spec: [spec.md](spec.md).

## Repo layout
- Layout: `monorepo` (pnpm workspaces `apps/*`, `packages/*`; no submodules,
  no turbo/nx).
- Affected package: `apps/sync-server` (test file only). Default branch `main`.
- Checks: `pnpm --filter @mosherw/sync-system-server test -- repo-hygiene`
  (or `cd apps/sync-server && pnpm exec vitest run test/repo-hygiene.test.ts`),
  `pnpm --filter @mosherw/sync-system-server typecheck`, root `pnpm lint`.

## Decisions
Decisions: none open. One design choice, made here in line with the existing
code (no ADR needed): a Dockerfile `ENV`/`ARG` or a `--build-arg` that names one
of the three secrets is flagged **whatever the value**, because a build arg or
image `ENV` is kept in the image config and history even when the value comes
from `${...}`. This matches the existing `-e`/`--env` guard (it already flags
`-e TOKEN_SECRET="$(cat ...)"`) and the Dockerfile test "has no ARG or ENV that
carries a credential". It is stricter than the AC, which it satisfies.

## Files to change
- `apps/sync-server/test/repo-hygiene.test.ts`: only the #51 block, i.e. lines
  from `/** The bodies of every fenced code block ... (#51). */` to the end of
  `describe('operator guide passes secrets safely (#51)')`. No other block, no
  edit to `docs/operator-guide.md`, `docs/roadmap.md` or any `ci.yml` check
  (#56 and #60 edit those in parallel).

## Approach
Let `NAMES` be `(TOKEN_SECRET(?:_PREVIOUS)?|REDIS_URL)` as today. Its trailing
`\b` / `["']?[ \t]*[:=]` already keeps `TOKEN_SECRET_FILE`,
`TOKEN_SECRET_PREVIOUS_FILE` and `REDIS_URL_FILE` out; the self-check now
proves that.

### 1. Whole-value safe pattern (gap 1)
Replace `SAFE_INTERPOLATION` and the `startsWith` prefixes in
`isSafeSecretValue` with one anchored pattern. A value is safe only if it is
exactly one safe token followed by an end-of-value boundary:

```ts
/** A whole value with no literal part: `${NAME}`, `${NAME:?msg}`, `${NAME?msg}` (bare or
 *  double-quoted), a generated `"$(openssl rand ...)"` or a compose `"$$(cat /run/secrets/x)"`,
 *  followed by the end of the line, a flow-collection end or `, `, a shell `&&`, `||`, `;`,
 *  a trailing `\` or a `#` comment (#59). */
const SAFE_SECRET_VALUE =
  /^(?:\$\{\w+(?::?\?[^}]*)?\}|"\$\{\w+(?::?\?[^}"]*)?\}"|"\$\(openssl rand [^)"]*\)"|"\$\$\(cat \/run\/secrets\/[\w.-]+\)")(?=[ \t]*(?:$|[}\]]|,[ \t]|&&|\|\||;|\\$|#))/;
```

`isSafeSecretValue(value)` becomes `SAFE_SECRET_VALUE.test(value)`. The value
passed in is still `m[2]`, the rest of the line after `:`/`=` (unchanged).

Effects: `${TOKEN_SECRET}abc`, `${TOKEN_SECRET:?}abc`,
`${SCHEME}://:pw@redis`, `"${TOKEN_SECRET}abc"`, `"${TOKEN_SECRET}"abc`,
`${TOKEN_SECRET}"`, `"$(openssl rand -base64 32)abc"`,
`"$$(cat /run/secrets/s)abc"` and `${TOKEN_SECRET},abc` are all unsafe.
Plain whitespace is deliberately **not** a terminator (YAML `NAME: ${X} abc`
has a literal suffix), so a shell `NAME=${X} cmd` is flagged too; the guide
has no such line, and strict is the right side to err on.

### 2. More assignment forms (gap 2)
Restructure `SECRET_ASSIGNMENT` as: one lead-in, optional spaces, an optional
keyword, an optional YAML `-`, then the name. Group 1 stays the name and
group 2 the value, so `literalSecrets` is unchanged.

```ts
/** A secret assignment: `NAME: value`, `NAME=value`, `- NAME=value`, at line start, after
 *  `{`, `[` or `,` in a flow map/sequence, or after a shell `&&`, `||` or `;`; optionally
 *  behind `export`, `readonly`, `env`, `declare -<flags>` or `typeset -<flags>` (#51, #59).
 *  Group 2 is the value; it sits in a lookahead, so a second key on the line is matched too. */
const SECRET_ASSIGNMENT =
  /(?:^|(?<!\$)\{|\[|,|&&|\|\||;)[ \t]*(?:(?:export|readonly|env|(?:declare|typeset)[ \t]+-[A-Za-z]+)[ \t]+)?(?:-[ \t]*)?["']?(TOKEN_SECRET(?:_PREVIOUS)?|REDIS_URL)["']?[ \t]*[:=][ \t]*(?=(.*)$)/gm;
```

Covers `env NAME=...`, `cmd && NAME=...` (also `&& export NAME=...`),
`|| NAME=...`, `; NAME=...`, the first item of `[NAME=...]`,
`declare -x` / `declare -rx` / `typeset -x`, `readonly`.

### 3. Build-time forms: `--build-arg`, Dockerfile `ENV`/`ARG`
- `SECRET_ON_COMMAND_LINE`: add `--build-arg` to the flag alternation:
  `(?:^|\s)(?:-e|--env|--build-arg)(?:\s+|=)?["']?(TOKEN_SECRET(_PREVIOUS)?|REDIS_URL)\b`
  (flag `m`, as today). `--env-file` stays unmatched. Update its doc comment.
- New, next to it:
  ```ts
  /** A Dockerfile `ENV`/`ARG` naming a secret, anywhere on the line: it stays in the image (#59). */
  const SECRET_IN_IMAGE =
    /^[ \t]*(?:ENV|ARG)[ \t][^\n]*?\b(TOKEN_SECRET(?:_PREVIOUS)?|REDIS_URL)\b/m;
  function secretInImage(text: string): string | null  // CRLF-normalised, returns match[0] or null
  ```
  Catches `ENV NAME=v`, legacy `ENV NAME v`, `ARG NAME`, `ARG NAME=v`,
  `ENV A=1 NAME=v`, `ENV NAME=${NAME}`. Uppercase only: lowercase `env` is
  the shell command and is handled by the assignment guard.
- The test `passes no secret with -e or --env in any example` becomes
  `passes no secret with -e, --env, --build-arg, ENV or ARG in any example`
  and also asserts `secretInImage(block)` is `null` for every block.

### No nested or overlapping quantifiers (AC4)
Rule applied to every new or changed regex, and the engineer re-checks it:
1. No `*`, `+` or `{n,}` applied to a group that itself contains `*`/`+`. The
   only quantified groups are `(...)?` (zero or one, cannot repeat).
2. Two adjacent quantified parts never share characters unless a required
   literal sits between them: `\w+` is followed by `:`, `?` or `}`;
   `[^}]*` by `}`; `[^)"]*` by `)`; `[\w.-]+` by `)`; `[ \t]+` after a
   keyword by a non-blank; `[ \t]*` in the lookahead by a non-blank
   alternative; `[^\n]*?` in `SECRET_IN_IMAGE` by a fixed name literal (one
   quantifier, so at most O(line) work per `ENV`/`ARG` line).
3. Lookaheads in JavaScript are atomic, so `(?=(.*)$)` is never re-entered.

Prototype result (all regexes above, run against every current guide block
and all self-check samples below): 0 mismatches; a 1,000,000-char
`TOKEN_SECRET: ${xxxx...` line takes ~17 ms; 100,000 `&& ` repeats ~40 ms.
Known and pre-existing, not backtracking: thousands of secret keys on **one**
line are quadratic, because each match captures the rest of the line (old
regex: 20,000 keys, about 5 s). Input is our own guide; out of scope.

## Self-check additions
Add to `has guards that catch what they are meant to catch (self-check)`.
Existing samples stay as they are.

`secretOnCommandLine(...)` not null:
- `docker build --build-arg TOKEN_SECRET=x .`
- `docker build --build-arg=REDIS_URL=x .`
- `docker build --build-arg "TOKEN_SECRET_PREVIOUS=x" .`
- `docker build --build-arg TOKEN_SECRET .`
- `'docker build \\\n  --build-arg TOKEN_SECRET=x .'`

`secretOnCommandLine(...)` null:
- `docker build --build-arg NODE_VERSION=22 .`
- `docker build --build-arg TOKEN_SECRET_FILE=/run/secrets/x .`
- `-e TOKEN_SECRET_FILE=/run/secrets/sync_token_secret`

`secretInImage(...)` not null:
- `ENV TOKEN_SECRET=abc`, `ENV TOKEN_SECRET abc`,
  `ARG REDIS_URL=redis://:pw@redis`, `ARG TOKEN_SECRET_PREVIOUS`,
  `ENV NODE_ENV=production TOKEN_SECRET=abc`, `ENV TOKEN_SECRET=${TOKEN_SECRET}`,
  `  ENV "REDIS_URL"="redis://:pw@redis"`

`secretInImage(...)` null:
- `ENV TOKEN_SECRET_FILE=/run/secrets/sync_token_secret`,
  `ENV REDIS_URL_FILE=/run/secrets/redis_url`, `ARG NODE_VERSION`,
  `ENV NODE_ENV=production`, `# ENV TOKEN_SECRET=abc`

`literalSecrets(...)` has length 1 (add to the `bad` loop):
- suffixes (gap 1): `    TOKEN_SECRET: ${TOKEN_SECRET}abc`,
  `    TOKEN_SECRET: ${TOKEN_SECRET:?}abc`, `    REDIS_URL: ${SCHEME}://:pw@redis`,
  `    TOKEN_SECRET: "${TOKEN_SECRET}abc"`, `    TOKEN_SECRET: "${TOKEN_SECRET}"abc`,
  `    TOKEN_SECRET: ${TOKEN_SECRET}"`, `'TOKEN_SECRET="$(openssl rand -base64 32)abc" \\'`,
  `        TOKEN_SECRET="$$(cat /run/secrets/s)abc" &&`, `    TOKEN_SECRET: ${TOKEN_SECRET},abc`
- forms (gap 2): `env TOKEN_SECRET=abc node dist/index.js`,
  `cd /srv && TOKEN_SECRET=abc node dist/index.js`,
  `cd /srv && export REDIS_URL=redis://:pw@redis`, `true || TOKEN_SECRET=abc`,
  `cd /srv; TOKEN_SECRET_PREVIOUS=abc`, `    environment: [TOKEN_SECRET=abc]`,
  `    environment: [SYNC_CONFIG_PATH=/x, REDIS_URL=redis://:pw@redis]`,
  `declare -x TOKEN_SECRET=abc`, `declare -rx TOKEN_SECRET=abc`,
  `readonly REDIS_URL=redis://:pw@redis`
- ReDoS probe: `'TOKEN_SECRET: ${' + 'x'.repeat(100_000)` (unterminated, so
  flagged; finishes well within the vitest timeout)

`literalSecrets(...)` is `[]` (add to the `ok` loop):
- `    environment: [TOKEN_SECRET=${TOKEN_SECRET}]`,
  `    environment: [TOKEN_SECRET=${TOKEN_SECRET}, SYNC_CONFIG_PATH=/x]`,
  `    TOKEN_SECRET: ${TOKEN_SECRET:?set it}  # required`,
  `cd /srv && TOKEN_SECRET="$$(cat /run/secrets/s)" &&`,
  `      TOKEN_SECRET_FILE: /run/secrets/sync_token_secret`,
  `      REDIS_URL_FILE: /run/secrets/redis_url`,
  `env TOKEN_SECRET_FILE=/run/secrets/s node`, `readonly TOKEN_SECRET`

## Contracts / data / Docker
Data model: none. Contracts: none. Docker impact: none.

## Docs impact
Docs impact: none. Test-only change; the operator guide already passes
(13 code blocks checked in the prototype, including the #58 `TOKEN_SECRET_FILE`
and `/run/secrets/` wording; the `--env-file`, `docker inspect`, `600`,
`TOKEN_SECRET_FILE`, `/run/secrets/` section test is untouched).

## Risks / edge cases
- Merge conflicts with #56 (ci.yml checks, same file) and #60 (guide):
  edits stay inside the #51 block at the end of the file; #56 edits the
  `CI workflow` describe around line 300. If #60 adds a guide block that the
  stricter guard flags, that is the guard working; #60 should fix the example.
- Residuals, accepted at implementation: `env A=1 NAME=x` (a name after another `env`
  assignment) and lowercase Dockerfile `arg`/`env` are not recognised;
  `${X}]abc` / `${X}}abc` count as safe. None appears in the guide.
- Security review fix round 1 (low advisories L1 to L4). Fixed: terminators
  are per context (YAML block, flow collection, shell); more assignment forms
  (any bare `NAME=`/`NAME+=` after a blank, `(`, `|`, `Environment=`, more
  keywords, Kubernetes `name:`/`value:`); `\` continuations, `ONBUILD`,
  lowercase `arg` and `onbuild env` in Dockerfiles; values are checked in place,
  so many keys on one line are linear. `env A=1 NAME=x` is now caught.
  Residuals, accepted (none appears in the guide; each would need bracket or
  quote tracking, or a regex with nested quantifiers):
  - A `,` lead-in counts as a flow collection without checking for an open
    `{`/`[`, so `A: x, NAME: ${X}, abc` passes; inside a real flow
    collection `${X}]abc` / `${X}}abc` still pass. The reverse: a multi-line
    flow map (`{` on the line above) is read as a YAML block, so
    `NAME: ${X},` there is flagged (strict side).
  - A quoted name after another word: `env A=1 "NAME=x"`,
    `Environment="A=1" "NAME=x"`. Kept out on purpose so the guide's
    `printf 'TOKEN_SECRET=%s\n'` stays allowed.
  - `Environment=A=1 NAME=${X}` counts as a shell value (safe), though systemd
    does not expand `${...}`.
  - Kubernetes pairs with `value:` before `name:`, a comment after the name, or
    the flow form `{name: NAME, value: x}`.
  - A `${NAME:?msg}` or `openssl rand` message over 200 characters counts as a
    literal (strict side); the cap keeps many keys on one line linear.
  - Mixed-case Dockerfile instructions (`Env`, `Arg`), a bare lowercase `env`
    with the legacy `env NAME value` form, and a custom `# escape=` directive.
  - Shell values followed by a command (`NAME=${X} cmd`) are flagged (strict
    side, unchanged).
- Known red on main, not caused by this issue: the release-files L11 test,
  until PR #104 merges. CI is paused (#54); checks run locally.

## Security
Security-sensitive: no
Test-only change in `apps/sync-server/test/repo-hygiene.test.ts`. It
tightens a guard over the docs; no runtime code, endpoint, config, secret,
schema or dependency changes. The regexes run only on repo files in the test
run (ReDoS is covered above anyway).

## Implementer model
Implementer model: sonnet
Single test file, regexes and every sample given exactly and prototyped
against the current guide, follows the existing #51 check in
`apps/sync-server/test/repo-hygiene.test.ts`, no open decisions.

## Test plan
| AC | Covered by |
|----|------------|
| 1 whole-value safe pattern, suffix forms fail | `literalSecrets` bad samples (gap 1 list) |
| 2 each assignment form fails | `literalSecrets` bad (gap 2 list), `secretOnCommandLine` `--build-arg` bad, `secretInImage` bad |
| 3 in self-check; current guide still passes | self-check additions; existing `passes no secret ...`, `sets no secret ...`, `documents the env file ...` tests stay green |
| 4 no ReDoS | review rule above; 100,000-char probe sample |

Run locally (CI paused):
```
cd apps/sync-server
pnpm exec vitest run test/repo-hygiene.test.ts
pnpm typecheck
cd ../.. && pnpm lint
```
Also, as a mutation check, temporarily revert each regex change locally and
confirm the matching new self-check samples fail (do not commit that).
Full `pnpm test` is optional; the release-files L11 failure is known (PR #104).

## Implementation chunks
1. `test(server): anchor the operator-guide safe-value check to the whole value`
   (`SAFE_SECRET_VALUE`, `isSafeSecretValue`, gap-1 samples, ReDoS probe)
2. `test(server): recognise env, readonly, declare, && and [ secret assignments`
   (`SECRET_ASSIGNMENT`, gap-2 samples and `_FILE`/flow-sequence ok samples)
3. `test(server): flag secrets in --build-arg and dockerfile env or arg examples`
   (`SECRET_ON_COMMAND_LINE`, `SECRET_IN_IMAGE`, `secretInImage`, renamed test,
   samples)

No docs chunk (`Docs impact: none`). Engineer updates `STATE.md` in its own
commit as usual.
