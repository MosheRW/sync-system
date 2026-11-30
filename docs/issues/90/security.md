# Security review (plan): #90 harden REL/IMG guards before rm -rf

Mode: plan. Reviewed: [spec.md](spec.md), [architecture.md](architecture.md),
current `RELEASING.md` (Phase B setup, steps 2, 3, 4, 6, 8, dry run, reader
section) and `apps/sync-server/test/release-files.test.ts` (#81 tests).

**Result: PASS.** No critical or high finding. The plan closes the #81
advisory: `V` is validated before `REL`/`IMG` are exported, step 8 compares
`REL` with an exact string instead of a glob, and step 6 refuses an empty
`REL`. Four low advisories and the required controls below.

## Assets and trust boundaries
- The maintainer's home folder and anything `rm -rf` can reach from the
  release blocks (step 8 `rm -rf "$REL"`, step 6 `rm -rf "$D/src"`).
- Input: shell variables `V`, `REL`, `IMG`, `HOME`, `MODE` in the
  maintainer's own interactive shell. Only the maintainer (or something
  already running as the maintainer) sets them. There is no remote input.

## Threats (STRIDE, short)
- **Tampering / destruction:** a typo or a stale value in `V`/`REL` (dry
  run, reader section or older `V` in the same terminal) makes `rm -rf`
  remove a folder that is not the release folder. This is the threat the
  issue fixes.
- **Elevation:** none. Everything runs as the maintainer. Another local user
  can't write into `$HOME` or the `chmod 700` release folder.

## Bypass analysis (what was checked)
| Case | Outcome under the plan |
|---|---|
| `V=1/../..`, `1.0.0/..`, `../1.0.0` | Refused by the regex (no `/` admitted), in setup and in step 8. |
| Trailing newline in `V` (`$'1.0.0\n'`, `$'1.0.0\n/../..'`) | Refused. Bash `[[ =~ ]]` compiles without `REG_NEWLINE`, so `$` matches only at the end of the string. Tested in Git Bash (C.UTF-8). JS `RegExp` without the `m` flag agrees. |
| Leading/trailing space, `v1.0.0`, `1.0`, `1.0.0-rc.1`, full-width or Arabic-Indic digits | Refused in bash (tested) and in JS. |
| `REL` differs from the folder of `V` (dry-run `mktemp`, reader `mktemp`, other version, `$HOME`) | Step 8 refuses: `[ a = b ]` is a literal comparison, no glob (the old `[[ == ... [0-9]* ]]` glob was the root cause). |
| `HOME` changed between setup and step 8 | Equality fails: refused, nothing removed. |
| `HOME` empty | `REL=/sync-release-X.Y.Z`: the only thing step 8 could remove is that one entry. Harmless. Accepted, as the plan says. |
| `HOME` unset | Setup outside the subshell gives `REL=/sync-release-X.Y.Z`, then the setup subshell (`set -u`) stops on `$HOME`. Step 6 and step 8 stop on `set -u` too. |
| `HOME` with spaces or glob characters | Every use is quoted and compared with `[ = ]`. No word splitting, no pattern. |
| `REL` itself a symlink at step 8 | `rm -rf` on a symlink operand without a trailing `/` removes the link, not the target (GNU and MSYS `rm`). Safe. |
| Bad `V` in setup | `REL`/`IMG` are unset first and not exported again. Steps 2, 3, 4 (`H="$REL"`) and 6 stop on `set -u` or on their guard, instead of using a stale folder. |
| Step 6 with `REL=` and `IMG=/image` | Refused by `[ -n "${REL:-}" ]`. |

## Step 6: is "non-empty REL" enough?
For the spec's goal, yes. With the new guard, step 6's `rm -rf` target is
always `"$REL/image/src"` with a non-empty `REL`. It can only be a folder
named `image/src` under whatever `REL` the maintainer set. Every path in
the doc sets `REL` to `$HOME/sync-release-$V` (setup) or a fresh `mktemp -d`
(dry run). The reader section sets `IMG` to its own `mktemp`, so
`IMG != REL/image` and step 6 refuses. The residual risk (a hand-set `REL`
such as `REL=$HOME` would remove `~/image/src`) needs a manual mistake and
has a fixed suffix, so it is advisory (L1). Pinning `REL` to
`$HOME/sync-release-$V` here would break the dry run, as the plan says.

## Findings
| # | Severity | Location | Issue | Fix |
|---|---|---|---|---|
| L1 | Low | architecture.md section 2 (step 6 check block) | With a non-empty but hand-set `REL` (for example `$HOME` or `.`), the check block still runs `rm -rf "$REL/image/src"`. It needs a maintainer mistake, and the target has a fixed suffix. | Optional: in the check block, accept `REL` only if `[ "$REL" = "$HOME/sync-release-$V" ] \|\| [ "${MODE:-}" = dry-run ]`. The dry run sets `MODE=dry-run`, and the push block never runs in a dry run. Or accept as is. |
| L2 | Low | step 6 check block, before `rm -rf "$D/src"` | The `[ ! -L "$REL" ]` check runs only at setup. A symlink planted later at `$REL/image` or `$REL/image/src` would be followed by `rm -rf "$D/src"`. Only the maintainer can write there (`chmod 700`, `$HOME`). On Git Bash without Developer Mode, `ln -s` copies instead of linking, so this mostly matters on Linux/macOS. | Optional: add `[ ! -L "$REL" ] && [ ! -L "$IMG" ] \|\| { echo 'REL or IMG is a symlink'; exit 1; }` before `rm -rf "$D/src"`. |
| L3 | Low | architecture.md test plan, step 6 row | The "exactly twice" count fails if a guard is removed, but not if the check block's guard is moved below `rm -rf "$D/src"`. | Required control T2 below. |
| L4 | Low | architecture.md test plan, regex row | The reject list has a trailing space but no trailing newline. | Required control T1 below. |

Out of scope, for the record (not counted):
- Step 2 `rm -rf "$H/out" "$H/release.bundle"` has no `REL` guard of its own.
  An unset `REL` stops on `set -u`. A `REL=""` gives `/out`, `/release.bundle`
  (#91 owns step 2).
- The reader checklist `- [ ] rm -rf "$IMG" "$REL"` is unguarded. Its own
  setup always re-exports both as `mktemp -d` (#100 / reader).

## Required controls (part of the plan)
1. **Setup:** `unset ... REL IMG` first. `REL`/`IMG` are exported only
   inside the `if` on `^[0-9]+\.[0-9]+\.[0-9]+$`, with no `exit` in the
   `else` branch. The setup subshell checks `[ "${REL:-}" = "$HOME/sync-release-$V" ]`
   and `[ ! -L "$REL" ]` before `mkdir -p`.
2. **Regex text:** unquoted on the right of `=~`, exactly
   `^[0-9]+\.[0-9]+\.[0-9]+$`. A quoted regex is a literal match in bash.
3. **Step 8:** the `V` regex line, then the exact equality line using
   `[ "${REL:-}" = "$HOME/sync-release-$V" ]` (single brackets, or `[[ ]]`
   with a quoted right side, never an unquoted glob), then `rm -rf "$REL"`.
   All three are in the same `( set -euo pipefail ... )` subshell. The old
   `sync-release-[0-9]*` glob is gone from the whole doc.
4. **Step 6:** the new guard line replaces the old one in both the check
   and the push blocks. In the check block it comes before
   `D="$IMG"` and `rm -rf "$D/src"`.
5. **Tests:**
   - T1: the JS regex extracted from the doc is built with
     `new RegExp(src)` (no `m` flag). Besides the plan's list, it rejects
     `'1.0.0\n'` and `'1.0.0\n/../..'`.
   - T2: in the step 6 check block, the index of the new guard line is
     less than the index of `rm -rf "$D/src"`. In the push block, it is
     less than the first `git -C "$D/src"`.
   - T3: in step 8 and in setup, each guard's index is less than
     `rm -rf "$REL"` / `mkdir -p "$REL"`, and no `)` closes the subshell
     between them (slice the block from `( set -euo pipefail` to `rm -rf`).
   - T4: `doc` does not contain `sync-release-[0-9]*` anywhere.
   - Each `expect` carries the guard line as its message, as the plan says.

## What I will check in code mode
- Every required control above, line by line in `RELEASING.md`.
- That the tests fail if a guard is removed or moved after the `rm -rf`
  (by reading the assertions, read-only. No edits).
- That nothing outside the planned hunks changed (step 2, `ci.yml`, BuildKit
  lines, reader R2 stay untouched).
- gitleaks on the PR commits, semgrep on the changed files, `npm audit`
  (high/critical only, no dependency change planned).
