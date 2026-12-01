# Security review (plan): #126 operator-guide secret check gaps

Mode: plan. Reviewed: [spec.md](spec.md), [architecture.md](architecture.md),
and the current check in `apps/sync-server/test/repo-hygiene.test.ts`
(`SECRET_ASSIGNMENT`, `SAFE_VALUE_TOKEN`, `SAFE_SECRET_VALUE`, `secretInImage`,
self-check `it`), and the code blocks of `docs/operator-guide.md`.

**Verdict: PASS** (critical 0, high 0, medium 1, low 3). The medium finding is a
bypass the plan itself would add; its fix is listed as required control RC1.

## Assets and trust boundaries
- Asset: the values of `TOKEN_SECRET`, `TOKEN_SECRET_PREVIOUS` and `REDIS_URL`
  (signing key, Redis credentials). The guard keeps the operator guide from
  teaching operators to put them on the command line, into an image, or as a
  literal in a copied example.
- Boundary: contributors (human or agent) edit `docs/operator-guide.md`; the
  test is the only automated control on its examples. Operators copy those
  examples into real deployments.
- No runtime code, dependencies, network surface or data changes. Test-only.

## Threats (STRIDE, brief)
- **Information disclosure:** an example that bakes a secret into an image
  (`ENV`/`ARG`), the process list (`-e`), or a literal value gets copied into
  production. Main threat; this issue narrows the forms that slip through.
- **Tampering with the guard:** a regex change that widens a "safe" form makes
  the guard silently weaker (a new bypass), or a change that rejects the current
  guide breaks the suite and invites someone to loosen it.
- **Denial of service (test):** a regex with nested quantifiers could hang the
  suite on a crafted guide line (AC4).

## Findings in the plan

| # | Severity | Location | Issue | Fix |
|---|---|---|---|---|
| S1 | Medium | architecture.md, Approach, N2 ("`SAFE_SECRET_VALUE.shell` also accepts … `` ` `` as value terminators") | An opening backtick glued to a value does **not** end the word: it starts a command substitution whose output is appended. `` TOKEN_SECRET=${TOKEN_SECRET}`echo abc` `` sets the secret to `<value>abc` (checked in bash: `X=foo; T=${X}`echo abc`` gives `fooabc`). Accepting `` ` `` as a terminator adds exactly the kind of bypass this issue removes. A closing backtick can't be told apart from an opening one without a parser (`` `;echo abc` ``, `` ` echo abc` ``, and a backtick at line end followed by a newline are all glued substitutions). | Do not add `` ` `` to the `shell` terminators. Keep it only as a `SECRET_ASSIGNMENT` lead-in. Drop the planned ok sample `` `TOKEN_SECRET=${TOKEN_SECRET}` `` (it becomes a conservative false positive; the guide has no such form). Add bad samples (RC1). A single `&` as terminator is fine: `${X}&abc` backgrounds the assignment and runs `abc` as a separate command (checked in bash). |
| S2 | Low | architecture.md, Approach, N3a (line loop) | The loop is sound if it follows Docker exactly; the risk is in the details: `\r\n` not normalized before the blank-line test (`^[ \t]*$` fails on `\r`), a comment line ending in `\` treated as continuing, or `#` counted as a comment when not the first non-blank character. Any of these reopens N3a or changes what the old join caught. | Implement as RC3. |
| S3 | Low | `SECRET_ASSIGNMENT` lead group (not in N1-N3) | A glued `)` before a name is not a lead-in, so a `case` arm `a)TOKEN_SECRET=abc;;` is not seen as an assignment. Contrived, same class as N2. | Either add `\)` to the `lead` group with a bad sample, or record it next to the `# escape=` note as an accepted gap. Engineer's choice; not blocking. |
| S4 | Low | architecture.md, N1 | The stricter `\` rule flags `${X}\` followed by an indented next line, which the shell joins as `${X}  abc` (two words, safe). This is a conservative false positive, not a weakness. The guide has no glued `}\` / `)"\` (line 89 has a blank before `\`). | Accept. Mention it in the JSDoc so nobody "fixes" it by re-allowing a glued `\`. |

Checked and sound (no finding):
- **N1:** moving `\\$` out of `[ \t]*(?:…)` into a separate `[ \t]+\\$` branch
  closes `${X}\`+newline+`abc` and `"$(openssl rand …)"\`+newline+`abc`. Escaped
  terminators (`${X}\;abc`) were already rejected and stay rejected. The guide's
  line 89 still passes.
- **N2 lead-ins:** `&&?` and `` ` `` in `lead` only add match starts; they cannot
  hide an existing match. `x&NAME=${x}` gets the `shell` context, which is right.
- **N3b:** the allow list `[\w -]{1,200}` (space only, no tab or newline)
  excludes every shell metacharacter (`; & | $ ` ( ) < > " '`) and keeps the
  200-character bound. All guide forms are `-base64 32`.
- **AC3:** no code block in `docs/operator-guide.md` uses `&NAME`, a backtick
  before a name, a glued `\`, or anything but `-base64 32` inside
  `$(openssl rand …)`. Existing `*_FILE` ok samples are untouched by all four
  changes (`\b` and the name group are unchanged).
- **AC4:** every new piece is a single bounded class or a flat alternative inside
  a sticky lookahead tried once per value. No quantified group contains a
  quantifier. The rejected single-regex N3a alternative was rightly rejected.

## Required controls (part of the plan)
- **RC1 (S1):** `SAFE_SECRET_VALUE.shell` terminators are `$`, `&&?`, `\|\|?`,
  `;`, `\)`, `[ \t]+#`, `[ \t]+\\$`. No backtick. Bad samples (`literalSecrets`
  length 1) for all three names: `` NAME=${NAME}`echo abc` ``, plus one
  `` NAME="$(openssl rand -base64 32)"`echo abc` ``. No backtick ok sample.
- **RC2 (N1):** a trailing `\` is a terminator only after one or more blanks;
  the old `\\$` inside `[ \t]*(?:…)` is removed. Bad samples as in the test plan
  for all three names; ok `NAME=${NAME} \` stays.
- **RC3 (N3a):** in `secretInImage`: normalize `\r\n` to `\n` first; a line is
  dropped only while continued and only if its first non-blank character is `#`
  or it is blank; a dropped line never sets or clears the continued state (even
  if it ends in `\`); "continued" is tested without nested quantifiers
  (`/\\[ \t]*$/` or `trimEnd().endsWith('\\')`); then the existing join. Samples
  from the test plan, including the `\r\n` and comment-ending-in-`\` ones, for
  all three names.
- **RC4 (N3b):** openssl branch is exactly `"\$\(openssl rand [\w -]{1,200}\)"`
  (bounded). Bad samples: `;`, `&&`, `$(…)`, `|` and a backtick inside the token.
- **RC5 (AC3/AC4):** all existing ok samples unchanged and passing; both guide
  checks pass; the two planned timing samples are added and stay under the 2 s
  budget; no quantified group contains a quantifier. The diff touches only the
  helpers and the self-check named in architecture.md (not the #134 lines or
  `helpers/workflow-policy.ts`).

## What I will check in code mode
- RC1-RC5 above, line by line in the diff.
- Each new or changed regex for nested/overlapping quantifiers and unbounded
  free-text classes.
- That no existing bad sample was removed or weakened, and no existing ok
  sample was turned into a bad one without a reason in the commit.
- That S3 is either fixed with a sample or recorded as an accepted gap.
- gitleaks over the PR commits; semgrep on the changed test file; `npm audit`
  high/critical (no dependency change expected).
