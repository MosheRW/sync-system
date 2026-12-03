# Security review (plan): #122 tighten step 6 REL/IMG guards

Mode: plan. Reviewed: [architecture.md](architecture.md), [spec.md](spec.md),
`RELEASING.md` step 6 (check block ~L524-552, push block ~L615-665), Phase B
setup (~L125-140), step 8 (~L741), `## Dry run (QA)` (~L1052), and
`docs/issues/108/security.md` (L-2, L-3, "#122 if folded in").

**Verdict: PASS.** No critical or high finding. The PASS assumes the
recommended options (Q1 A, Q2 B). Declining either one is a risk the user
accepts at Gate 2 (rated below). It does not block.

## Assets and trust boundaries
- **Maintainer's files on the release host.** `rm -rf "$D/src"` runs with
  the maintainer's rights. Its target comes from the shell variables
  `REL`/`IMG`, which are typed or pasted by hand and can be left over from
  another block (dry run, reader R2).
- **Published server image.** The push block's `"$D/src"` is the build
  context of the credentialed multi-platform push to GHCR and Docker Hub.
  Whoever can write there between the clean-tree check and
  `docker buildx build` can change a public image.
- **Boundaries.** Maintainer shell to filesystem. Other local users on
  multi-user Linux/macOS hosts (shared `/tmp`, readable `$HOME`). Windows:
  the profile ACLs (`chmod 700` is a no-op in Git Bash).

## Threats
| # | Who | What | Today | After the plan |
|---|---|---|---|---|
| T1 | Maintainer's own mistake (hand-set or leftover `REL`) | `rm -rf` outside the release folder, e.g. `REL=$HOME` deletes `~/image/src` | Possible (#90 L1) | Refused: release folder of `V`, or (dry run) a `tmp.*` folder directly under `TMPDIR` |
| T2 | Maintainer mistake: leftover `MODE=dry-run` | Same as T1 through the dry-run exception | n/a | Q2 A: open. Q2 B: closed |
| T3 | Another local user, symlinked `REL`/`IMG` | `rm -rf` through the link; push builds a folder they can write | Possible (#90 L2) | Refused in check block; in push block only with Q1 A |
| T4 | Another local user, TOCTOU (swap after the check) | Replace `IMG` with a link between the check and `rm -rf` / the build | Possible with a writable parent | Needs write access to `REL` (maintainer-owned `0700` folder under `$HOME` or `mktemp -d`), so only the maintainer or root. Residual: F-1 |
| T5 | Spoofed `TMPDIR` | Widen the dry-run exception | n/a | Only `<TMPDIR>/tmp.*/image/src` is reachable, so no meaningful widening (see Q2) |

## Option assessment

### Q2: dry-run rule. Required: option B
- **Option A (`MODE=dry-run` alone)** brings back T1 for any terminal with
  `MODE=dry-run` set. The dry run's own export line sets it, and only the
  Phase B setup unsets it. A maintainer who then hand-sets `REL` (instead of
  pasting the setup) again deletes `~/image/src`. AC1 asks for a refusal of
  a REL that is not a "dry-run folder", and option A doesn't check a folder
  at all. If the user picks A anyway: **Low** (reopens #90 L1 for one
  path). Advisory, recorded as accepted risk.
- **Option B** was checked in Git Bash (this host, `TMPDIR=/c/Users/.../Temp`)
  with the plan's exact lines:

  | Input (`MODE=dry-run` unless noted) | Result |
  |---|---|
  | `REL=$(mktemp -d)`, `IMG=$REL/image` | OK |
  | `REL=$(mktemp -d)/` (trailing slash) | OK, same folder |
  | `REL=$(mktemp -d)/..` | refused (`basename` is `..`) |
  | `REL=$HOME` | refused |
  | `TMPDIR=$HOME REL=$HOME` | refused (`dirname $HOME` is not `$HOME`) |
  | `TMPDIR=/ REL=/tmp.x` (folder missing) | refused (`${TD%/}` is empty; `-d` would refuse anyway) |
  | `TMPDIR=` (empty) `REL=/tmp/tmp.zz` (missing) | passes the dry-run line (`${TMPDIR:-/tmp}`), refused by `-d` |
  | `MODE=DRY-RUN` (wrong case) | refused (release-folder branch) |
  | `MODE` unset, `REL=$(mktemp -d)` | refused |
  | Windows-form `TMPDIR` (`C:/...` or `C:\...`) | `mktemp -d` and `dirname` agree, so OK |

  - **Normalisation.** `dirname` drops a trailing `/` and collapses the
    `//` that `mktemp` writes when `TMPDIR` ends in `/` (macOS
    `/var/folders/.../T/`, and checked here with a trailing-slash `TMPDIR`).
    `${TD%/}` strips one `/`. A `TMPDIR` ending in `//` gives a false
    refusal, which fails closed. `.`/`..` segments are never resolved, so
    they can only fail the string compare. They can't move the target out
    of `<TMPDIR>/tmp.*`.
  - **TMPDIR spoofing.** An attacker can't set the maintainer's
    environment. If the maintainer sets `TMPDIR` by mistake, the most
    `rm -rf` can reach is `<that dir>/tmp.<x>/image/src`. Accept.
  - **Odd `REL`.** A `REL` starting with `-` makes `dirname` fail, so the
    compare fails and the block refuses (fails closed). No `--` needed.
  - **macOS.** `/tmp` → `/private/tmp` and `/var` → `/private/var` are
    symlinks in a *parent* component. `-L` tests only the last component,
    so there's no false refusal. Engineer: run the manual check on macOS if
    one is available. Otherwise this rests on POSIX `dirname`/`test -L`
    semantics.

### Q1: push block guard. Required: option A
`"$D/src"` is the build context of the credentialed push. The window
between the `status --porcelain --ignored` check and `docker buildx build`
is long, because two tokens are created and typed in it. With a symlinked
or hand-set `IMG` that points into a folder another local user can write,
that user can change the published image's sources in that window. The two
lines cost almost nothing, carry no dry-run branch (the dry run never runs
the push block), and close what #108's review flagged. If the user picks
B: **Medium** (needs a multi-user host plus a maintainer mistake, but the
impact is a tampered public image). Advisory, recorded as accepted risk.

### Optional items
| Item | Assessment | Advice |
|---|---|---|
| L-3 prose (same Docker context) | Prose only. Documents the one way #108's check could pass on another engine | **Fold in** (chunk 5). Declining the `--context <Endpoint>` code variant here is fine |
| L-2 builder re-check before build | Low. Needs the maintainer's own action during token entry. Changing #108's count pin conflicts with AC5 | **Follow-up issue** (agree with architect) |
| R3/R4 `--ignored` | Low. R3 clones fresh, so the practical gain is small. It's reader scope, and it breaks #77 pins | **Follow-up issue**, together with L-2 |

## Findings in the plan
| # | Severity | Location | Issue | Fix |
|---|---|---|---|---|
| F-1 | Low | architecture.md, Q2 B dry-run branch | The dry-run branch accepts any existing `tmp.*` folder under `TMPDIR`, including one another user created in a shared `/tmp`, if the maintainer hand-sets `REL` to it. Its owner can swap `image` for a symlink after the `-L` check. `rm -rf "$D/src"` then follows the intermediate link and deletes `<target>/src` with the maintainer's rights. Needs a maintainer mistake plus a local attacker. | Advisory: add `[ -O "$REL" ]` to the symlink/`-d` line (or to the dry-run branch only). The architect rejected `-O` as a platform assumption. `-O` works in Git Bash, Linux and macOS, and here it covers a case the release-folder equality doesn't (`mktemp -d` folders are `0700` and owned by the maintainer, so no false refusal). User's call. |
| F-2 | Low | architecture.md, Test plan item 4 (behavioural test) | The test runs a slice of `RELEASING.md` through `bash`. If the end marker (`SRC_URL=`) is renamed or missing, a naive slice runs to the end of the block: `rm -rf`, `git clone` and `docker buildx build` with the developer's environment. Inherited `MODE`/`REL`/`IMG`/`SRC_URL` from the developer's shell would also skew the cases. | Required control C6 below. |
| F-3 | Low (info) | architecture.md, Risks, "Junctions may not be reported as symlinks" | Checked on this host: Git Bash's `[ -L ]` is **true** for an NTFS junction (`mklink /J`). Without Windows developer mode, `ln -s` makes a copy, not a link. So the stated gap doesn't exist in Git Bash. | Don't write a "junctions are not detected" limit into `RELEASING.md`. If anything, say the check also refuses junctions in Git Bash. |
| F-4 | Low (accepted) | Both blocks, between the check and `rm -rf` / the build | Residual TOCTOU. Swapping `REL` or `IMG` after the check needs write access to `$HOME`, to the maintainer's `0700` `REL`, or to a sticky `/tmp` entry the maintainer owns, so only the maintainer or root. On Windows the profile ACLs apply. | Accept. No `realpath`/`readlink` (rightly rejected). |

No critical, high or medium finding in the plan as recommended.

## Required controls (part of the plan)
- **C1** Check block, non-dry-run branch: the line
  `[ "${REL:-}" = "$HOME/sync-release-$V" ] || { echo 'REL is not the release folder of V (Phase B setup)'; exit 1; }`,
  byte-identical to step 8. `MODE` unset, `release` or `check` must take
  this branch.
- **C2** Check block, dry-run branch per **Q2 B**: exact
  `"${MODE:-release}" = dry-run` comparison (case-sensitive), `dirname` of
  `REL` equal to `${TMPDIR:-/tmp}` with one trailing `/` stripped, and
  `basename` matching `tmp.*` in `[[ ]]` (unquoted pattern).
- **C3** Check block: `[ -d "$REL" ] && [ ! -L "$REL" ] && [ ! -L "$IMG" ] || { ...; exit 1; }`.
- **C4** Order: every new line sits inside the `( set -euo pipefail`
  subshell, **after** the `V` regex line (so `$V` can't carry `/` or
  `..`) and the existing #90 guard (unchanged), and **before**
  `D="$IMG"`, `mkdir -p "$D"` and `rm -rf "$D/src"`. No `exit` is
  replaced by `return` or `echo` alone.
- **C5** Push block per **Q1 A**: C1's line and C3's line (byte-identical),
  after the existing guard and `MAJOR`/`MINOR`, before `D="$IMG"` and the
  first `git -C "$D/src"`. No dry-run branch and no `MODE` reference in the
  push block.
- **C6** Behavioural test (F-2):
  - Slice from the `[[ "$V" =~` line to the `SRC_URL=` line, and
    `expect` both indexes to be found (`>= 0`, end > start) **before**
    running anything.
  - Assert the slice contains none of `rm `, `git `, `docker`, `mkdir`,
    `curl`.
  - Run it with an explicit `env` object (`HOME`, `TMPDIR`, `PATH`, `V`,
    `M`, `REL`, `IMG`, `MODE` only when the case sets it). Don't spread
    `process.env` with `MODE`/`REL`/`IMG`/`SRC_URL`/`REF` left in.
  - Use only folders under one fresh `mkdtemp`, and remove it with
    `fs.rmSync` on that exact path in `afterAll`/`finally`.
- **C7** AC5: the #90 guard line and every existing #81/#82/#90/#91/#108/#128
  assertion are unchanged. The test file diff only adds lines (plus the
  header comment).
- **C8** Prose: the step 6 and dry-run sentences describe the rule as
  implemented, and nothing claims a Windows junction gap (F-3). Error
  messages stay fixed strings: no token or secret is echoed. Printing paths
  is fine, since none is secret.

## What I will check in code mode
- C1-C8 exactly, with the exact text in both blocks and the order relative
  to `rm -rf "$D/src"`, `D="$IMG"` and the first `git -C "$D/src"`.
- I'll run the guard slices myself in Git Bash (read-only, in `/tmp`) with
  the cases in the Q2 table, plus a symlinked/junctioned `REL` and `IMG`.
  Both blocks must accept the Phase B setup's exact values.
- The behavioural test can't run destructive commands (C6), and isn't
  skipped on Linux/macOS.
- The `git diff` of `RELEASING.md` stays inside step 6 and `## Dry run (QA)`
  (plus chunk 5's sentence if L-3 is folded in). No change to step 2, R2-R4,
  the token or builder checks, or the #90 guard line.
- gitleaks on the PR's commits, semgrep on the changed files, `npm audit
  --audit-level=high` (no dependency change expected).
