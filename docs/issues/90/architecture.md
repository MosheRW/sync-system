# Architecture: #90 fix(release): harden REL/IMG guards in RELEASING.md before rm -rf

Path: fast. Spec: [spec.md](spec.md).

## Repo layout
- Layout: `monorepo` (pnpm workspaces `apps/*`, `packages/*`; no submodules).
- Touched: root `RELEASING.md` (doc only) and `apps/sync-server` (test only).
- Checks: `pnpm --filter @mosherw/sync-system-server test` (vitest, file
  `test/release-files.test.ts`), plus root `pnpm lint` and `pnpm typecheck`.

## Decisions
Decisions: none open. The version format stays `X.Y.Z`
(`^[0-9]+\.[0-9]+\.[0-9]+$`): it is the only form RELEASING.md and the other
blocks (steps 1, 2, 4, 6) accept; no prerelease form is used anywhere.

## Approach
All guards keep the existing block style: the setup lines are pasted into the
interactive shell, so they never `exit`; checks inside `( set -euo pipefail
... )` subshells `exit 1` as today.

### 1. Phase B setup (RELEASING.md ~line 125)
Clear stale values first, then export `REL`/`IMG` only after `V` matches:

```sh
unset REF MODE SRC_URL M REL IMG        # left over from a dry run, an older V or a bad V
export V=1.0.0                          # the version on main
export PR=0                             # the merged PR to release, see "Which PR" below
if [[ "$V" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  export REL="$HOME/sync-release-$V"    # outside the repo; the same in every terminal
  export IMG="$REL/image"               # the step 6 clone
else
  echo 'set V=X.Y.Z, then paste these lines again'
fi
( set -euo pipefail
  [[ "$V" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo 'set V=X.Y.Z'; exit 1; }
  [ "${REL:-}" = "$HOME/sync-release-$V" ] || { echo 'REL is not set (Phase B setup)'; exit 1; }
  [ ! -L "$REL" ] || { echo "$REL is a symlink"; exit 1; }
  mkdir -p "$REL" && chmod 700 "$REL"
)
```

- `if`/`else` with `echo`, no `exit`: a bad `V` leaves `REL`/`IMG` unset and
  the terminal open. Because they are unset (not stale from an earlier V),
  every later block stops on `set -u` or its own guard instead of using an
  old folder.
- The two `export` lines keep their exact text (already pinned by the #81
  test), only indented inside the `if`.
- Add one sentence under the block: a bad `V` leaves `REL` and `IMG` unset.

### 2. Step 6 check and push blocks (~lines 502 and 585)
Replace only the REL/IMG guard line, identical in both blocks:

```sh
  [ -n "${REL:-}" ] && [ "${IMG:-}" = "$REL/image" ] || { echo 'set REL and IMG (Phase B setup)'; exit 1; }
```

A non-empty `REL` with `IMG = "$REL/image"` implies a non-empty `IMG`, so the
old `[ -n "${IMG:-}" ]` is covered. `REL` is deliberately not pinned to
`$HOME/sync-release-$V` here: the dry run uses `REL="$(mktemp -d)"`. No other
line of either block changes (the BuildKit/builder lines belong to #108).

### 3. Step 8 cleanup (~line 698)

```sh
  ( set -euo pipefail
    [[ "${V:-}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo 'set V=X.Y.Z (Phase B setup)'; exit 1; }
    [ "${REL:-}" = "$HOME/sync-release-$V" ] || { echo 'REL is not the release folder of V (Phase B setup)'; exit 1; }
    rm -rf "$REL"
  )
```

The regex admits no `/`, so `V=1/../..`, `V=1.0.0/..` and `V=../1.0.0` are
refused before the equality check; the exact string equality (not a glob)
refuses any `REL` other than the folder of `V`. The old glob
`"$HOME"/sync-release-[0-9]*` is removed.

### Alternatives rejected
- Executing the guard snippets in `bash` from the test: there is no such
  pattern in `release-files.test.ts` (it reads files and runs only
  `git ls-files`), and `bash` is not guaranteed on PATH for Windows
  contributors. Instead the test extracts the regex from the doc and
  evaluates it in JS, as `expectScopeCheck` already evaluates the scope
  `case` (bash ERE and JS agree for this pattern: digits, escaped dots,
  anchors).
- `exit` in the setup lines: would close the maintainer's terminal.
- A shell function with `return`: not the existing style.

## Files to modify
- `RELEASING.md`: Phase B setup (unset, conditional export, subshell REL
  check, one sentence), the step 6 guard line in the check and push blocks,
  the step 8 guard.
- `apps/sync-server/test/release-files.test.ts`: update the #81 tests
  ("keeps bundles and outputs outside the repo ...", "re-clones in the check
  block ...") and add the #90 assertions below.

Data model: none. Contracts: none. Docker impact: none.

Docs impact: `RELEASING.md` is the change itself (plus one sentence under the
setup block); no other docs.

## Test plan (`release-files.test.ts`, string/regex style)
| AC | Assertion |
|---|---|
| `REL` not exported on bad `V` | In the setup block: the `unset` line includes `REL IMG`; the line `if [[ "$V" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then` comes before both `export REL=` and `export IMG=` lines, which come before `else`; no `export REL`/`export IMG` before the `if`; the `else` branch echoes and has no `exit`. The subshell checks `[ "${REL:-}" = "$HOME/sync-release-$V" ]` before `mkdir -p`. |
| Step 8 refuses invalid `V` / other `REL` | The step 8 block has the `V` regex line and the exact equality line, both before `rm -rf "$REL"`; it no longer contains `sync-release-[0-9]*`. |
| Step 8 refuses `V=1/../..` | Extract the regex from step 8's `[[ "${V:-}" =~ ... ]]` line into a JS `RegExp`; it accepts `1.0.0`, `10.2.33` and rejects `1/../..`, `1.0.0/..`, `../1.0.0`, `1.0`, `v1.0.0`, `1.0.0-rc.1`, the empty string and `1.0.0` with a trailing space. Same check on the setup `if` regex. |
| Step 6 refuses empty `REL` | The new guard line appears exactly twice in step 6; the old `[ -n "${IMG:-}" ] && [ "$IMG" = "${REL:-}/image" ]` appears zero times. |
| Removing a guard fails a test | Each assertion targets one guard line, with the line as the `expect` message; removing or reordering it fails. |

Manual (QA, Git Bash): paste the setup with `V=1/../..`: message printed,
terminal stays open, `echo "${REL-unset}"` prints `unset`. Run step 8 with
`V=1/../.. REL=$HOME` and with `V=1.0.0 REL=$HOME/sync-release-1.0.1`: both
refuse, nothing removed. Run the step 6 check block with `REL=` and
`IMG=/image`: refused.

## Risks / edge cases
- `HOME` empty: `REL` becomes `/sync-release-X.Y.Z`, a harmless path; an
  unset `HOME` stops on `set -u`. Accepted.
- `[0-9]` in unusual locales never matches `/` or `.`; still safe.
- #91 edits step 2 and `ci.yml` in parallel. This plan does not touch them;
  only textual conflicts in other hunks of `RELEASING.md`/the test file are
  possible.
- The dry run (`REL="$(mktemp -d)"`) still passes the step 6 guard and never
  runs step 8.

## Security-sensitive areas
Security-sensitive: yes
- Step 8 `rm -rf "$REL"` and step 6 `rm -rf "$D/src"` (path guards).
- Maintainer-supplied `V` flowing into filesystem paths (setup).
- Not touched: tokens, logins, builder pinning, step 2.

## Implementer model
Implementer model: opus
Reason: security-sensitive (guards in front of `rm -rf`) and the tests must
pin shell semantics exactly; Sonnet is excluded for `Security-sensitive: yes`.

## Implementation chunks
Each fix commit updates its own test assertions, so every commit stays green.
1. `fix(release): validate V before exporting REL and IMG`
   (setup block and sentence; setup assertions)
2. `fix(release): require a non-empty REL in the step 6 guards`
   (both step 6 guard lines; guard-count assertions)
3. `fix(release): pin REL to the folder of V before step 8 rm -rf`
   (step 8 block; step 8 assertions and the JS regex evaluation)

No separate docs chunk: `RELEASING.md` is updated within chunks 1-3.
