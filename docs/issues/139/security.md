# Security review (plan): #139 Node image bump without the #92 registry check

Reviewed: [architecture.md](architecture.md) (commit 59c461f),
[spec.md](spec.md), [ADR 0029](../../decisions/0029-node-image-bump-verification.md)
(Proposed), `RELEASING.md` "Before you start", step 2, step 4, step 6,
"Dry run (QA)" and "Known limits", `scripts/release/lib.ts`
(`readTarball`, `checkEntries`, `tarballName`), and
[#92's security review](../92/security.md).

**Verdict: PASS**: critical 0, high 0, medium 1, low 6. The required
controls below are part of the plan. No secret, token, endpoint, dependency
or user data is in scope.

## Assets and trust boundaries

- **Asset:** the integrity of what the next packages release publishes. After
  a bump, the first release on the new digest publishes tarballs the new
  image built. The bump procedure is the only point where the new image's
  output is checked before that.
- **Asset:** the #92 guard (`release:dry-run` registry comparison). It must
  keep its behaviour under `MODE=dry-run` and never be skippable from
  Phase B.
- **Boundary 1:** the new `node:24` image (under test) to its own output
  (the tarballs). Its output is semi-trusted: built from our sources, by an
  image we have not trusted yet.
- **Boundary 2:** the old, pinned image (trusted, it was the release image)
  running `same-content.ts` over both outputs, offline and read-only.
- **Boundary 3:** the maintainer's shell (`MODE`, `REL`, `OLD_NODE_IMAGE`
  values that pick code paths and mounts).

## Threats (STRIDE, brief)

| Threat | Who / how | Plan's answer |
|---|---|---|
| Tampering (guard bypass) | A leftover or mistyped `MODE` turns off the #92 check in a real release or QA run | `case` allow-list; `image-bump` shares the release `else` branch, which never ran the registry check; `dry-run.ts` untouched; no env/flag skip (D1.3 rejected) |
| Tampering (content) | A new image changes `dist/` or `package.json` content while packing deterministically | Run-to-run `diff` (A) cannot see it; C compares per-file sha512 against an old-image build |
| Tampering (grader) | The image under test grades its own output | C runs the comparison in the **old** image |
| Spoofing | `OLD_NODE_IMAGE` set to an arbitrary or unpinned image | Derived from `main`'s `RELEASING.md`, regex-checked as `node:24@sha256:<64 hex>`, must differ from the new pin |
| Information disclosure | The comparison container reads the repo (and any local `.env`) | `--network none`, read-only mounts, no output files |
| DoS | A crafted or broken tarball (gzip bomb, huge file) | Size cap before read; any error fails the check (fail closed) |
| Elevation | Tar-controlled paths printed to the terminal | Required control C9 below |

## Decision views

**D1 (how the bump avoids the registry comparison).**
- **Option 1, `MODE=image-bump` (recommended): agree.** It changes no
  guard code. Because it lands in the same `else` branch as `release`, a
  leftover `MODE=image-bump` in Phase B runs exactly the release commands.
  Under `MODE=release` the registry lookup never ran (the plan's AC4 note is
  correct: `release` runs `pack:check`, only `dry-run` runs
  `release:dry-run`), so nothing is weakened. Step 6's folder guard treats
  `image-bump` like `release` (it needs `REL=$HOME/sync-release-$V`), so a
  bump's `mktemp -d` folder cannot reach the push path.
- Option 2, reuse `MODE=release`: the same security outcome, but tests
  cannot pin "only the bump procedure uses this path", and the text reads
  as Phase B. Acceptable, weaker for review.
- Option 3, skip flag/env: **reject.** A skip inside the guard, reachable
  through an inherited env var, is exactly what AC5 forbids (the same class
  as `NODE_TLS_REJECT_UNAUTHORIZED=0` in #92 L4).

**D2 (what checks the content).**
- **A, run-to-run diff only:** proves determinism, not content. A
  regression in the new image that changes `dist/` passes and ships in the
  next release. Acceptable only as a conscious risk acceptance; it removes
  the only content check the bump has.
- **B, compare with published npm tarballs:** the strongest anchor (what
  users installed), but it adds network code that downloads and unpacks
  untrusted gzip/tar. That needs decompression caps, a stricter tar parser
  and the #92 fetch controls (C1-C8 there). It needs its own plan and review.
  Not recommended for this fix.
- **C, old-digest build checked in the old image (recommended): agree.**
  No network, no third-party input. It ignores zlib-only byte differences
  by design and catches content changes. The grader is the already trusted
  image. Residual limit, see M1: it is a regression check, not proof
  against a malicious image.

## Findings in the plan

| # | Severity | Location | Issue / attack scenario | Fix (required control) |
|---|---|---|---|---|
| M1 | Medium | ADR 0029 D2.3 / C "Pros", architecture.md D2 | The ADR says C "catches an image that changes the packed files", including "a tampered image". `readTarball` is a minimal parser: it ignores pax `size`/`linkpath` records, header checksums, `linkname`, and stops at the first zero block. A hostile new image could write a tarball that this parser reads as identical while npm/node-tar reads it differently. It could also behave honestly at bump time and differently at release time. C reliably catches **unintended** changes (regressions), not a hostile image. Overstating it could lead a reviewer to relax the provenance checks. | **C1**: ADR 0029 and the `RELEASING.md` text describe C as a check that the new image packs the **same content** (regression check). The provenance and attestation checks stay the defence against a tampered image. Drop "tampered image" from the C pros, or qualify it. |
| L1 | Low | architecture.md Approach 4 (`contentEntries`) | `readTarball` does not parse `linkname`, so two symlinks (type `2`) or hard links (type `1`) with different targets compare as equal (empty content, same type). Today `pack:check` rejects them, but in the new image that is the image grading itself. | **C2**: `contentEntries` fails on any entry type other than `0` (file) and `5` (directory). A test covers a type-`2` entry. |
| L2 | Low | Approach 4, file names | The tarball names come from `tarballName(pkg.name, version)` with `version` read from `packages/*/package.json`. A version like `../x` would build a path outside `<dir>`. The input is in-repo, but the script should not depend on that. | **C3**: check each version against `^\d+\.\d+\.\d+$` before building a name, and check that `path.basename(name) === name`. Join only with the given dir. |
| L3 | Low | Approach 4, `contentDigest` | Lines are `type path sha512` joined by newlines. A path that contains a newline or a space could make two different entry sets serialise to the same digest text. | **C4**: reject any path with a control character (`[\x00-\x1f\x7f]`), or serialise each entry unambiguously (for example `JSON.stringify([type, path, sha512])`). |
| L4 | Low | `readTarball` (`gunzipSync` without `maxOutputLength`) | A 20 MiB gzip can expand to gigabytes and crash the container. The result is only a failed bump, as long as the crash counts as a failure. | **C5**: fail closed. Every exception (gunzip, RangeError, OOM exit) ends with a non-zero exit and never prints `same-content: ok`. Advisory: before `readTarball`, run a bounded `gunzipSync(buf, { maxOutputLength: 256 * 1024 * 1024 })` in `same-content.ts`, so `lib.ts` stays unchanged. |
| L5 | Low | Risks, `OLD_NODE_IMAGE` | If the old pin is read from a stale local `main` while the old build used another commit, the grader and the old build may come from different images. | **C6**: take the old pin from the same commit as the old build: `OLD_M="$(git rev-parse main)"`, then `git show "$OLD_M":RELEASING.md`. Regex-check it as planned, and require it to differ from the new `NODE_IMAGE`. |
| L6 | Low | Dry run (QA) after a bump (not in the plan) | After a bump merges, a Dry run (QA) on a commit whose versions are already on npm, including "Run it on the released tag", the advice in the mismatch bullet, fails the #92 comparison until the next version bump. An operator may then be tempted to bypass the guard (the same pressure as #92 N1). | Advisory: in the zlib bullet of Known limits (chunk 4), add one sentence: after a Node bump, the published-version comparison in the Dry run (QA) applies again from the next version. Run QA dry runs on the release PR, where the versions are not published yet. Do not change the guard. |

## Required controls (the engineer must implement them; I check them in code mode)

**MODE allow-list (step 2 block)**
- **C7**: `case "$MODE" in release|dry-run|check|image-bump) ;; *) ... exit 1 ;; esac`
  stays before `git bundle create` and any `rm`. The default stays
  `MODE="${MODE:-release}"`. The container script keeps exactly three
  branches: `check`, `dry-run` (the only one that runs `pnpm release:dry-run`),
  and the final `else` (`pnpm pack:check --out /out`). There is no
  `image-bump` branch that runs fewer checks: install, audit, lint,
  typecheck, test, build and smoke all still run before the `if`.
- **C8**: no change to `dry-run.ts`, `dry-run.test.ts`, `lib.ts`,
  `pack-check.ts`, step 4, step 6, or the Dry run (QA) `MODE=dry-run` line.
  No new env var or flag is read by any release script. `MODE=image-bump`
  appears only in the "Before you start" bump bullets and in the step 2
  `case` line and `MODE` paragraph (pinned by a test, as planned).

**`same-content.ts`**
- C2 to C5 above, plus:
- **C9**: paths and file names printed to stdout/stderr are escaped (for
  example `JSON.stringify(path)`), so tar-controlled bytes cannot send
  terminal escape sequences. Only fixed strings, the computed digests and
  escaped paths are printed.
- **C10**: directory checks, as planned. `lstat` on each of the four
  expected names: a regular file, not a symlink. The cap (20 MiB) is checked
  on `lstat().size` before reading. `readdir` is used only to find extra
  names (fail), never to choose what to open. The two dir arguments are
  `lstat`'d too and must be directories, not symlinks.
- **C11**: Node built-ins only (no new dependency), no network module, no
  writes. Exactly two args, otherwise a usage error and exit 1. Mirror
  `dry-run.ts`: an `import.meta.main` guard, so tests import pure functions
  without side effects.
- **C12**: `compareContent` fails on missing, extra, type-changed and
  content-changed entries and on duplicate paths in either tarball. Also
  require that both sides have the same set of tarball file names. Never
  stop at the first tarball: report all, then exit 1.

**The comparison `docker run`**
- **C13**: one `( set -euo pipefail; export MSYS_NO_PATHCONV=1; ... )`
  block. The host paths for the repo, `$REL/old` and `$REL/out` are each
  converted with `cygpath -m` when `cygpath` exists, the same `H=` pattern
  as step 2, and quoted. Flags: `--rm --network none --read-only`, all
  three bind mounts `:ro`, no `-e`, no `--env-file`, no published port,
  no `--privileged`, image `"$OLD_NODE_IMAGE"` only after the regex check
  in C6. Advisory: add `--cap-drop ALL --security-opt no-new-privileges`
  (both work on Docker Desktop and Linux). Do not add `--user` unless it is
  tested on a Linux host: a `mktemp -d` folder is mode 700, and another
  uid cannot read it.
- **C14**: the block checks that `$REL/old` and `$REL/out` exist and are not
  symlinks before the run. It treats any non-zero exit, or output without
  `same-content: ok`, as a stop. The text says: on any difference, stop
  the bump and review. Never re-run with a different old build to get green.
- **C15**: the bump bullets still contain the two new-digest runs, the `cp`
  plus `diff` lines, and "record in the PR". They contain no `MODE=dry-run`
  and no wording that tells the maintainer to ignore a failure (AC1).

**Docs**
- C1 (honest scope of C) and the L6 sentence, in chunk 4 and the ADR
  (chunk 1).

If the user picks **D2 = A**: C2 to C5 and C9 to C14 fall away, C7, C8, C15
and C1 stay (C1 then becomes: the ADR and Known limits state that the bump
does not check content, only determinism). If the user picks **D1 = 2**:
C7 becomes "no `case` change" and the C8 placement test pins
`MODE=release` in the bump bullets instead. **D2 = B** needs a new plan and
a new security plan review.

## What I will check in code mode

- C1 to C15 in the diff of `RELEASING.md`, ADR 0029, `same-content.ts`,
  its tests and `release-files.test.ts`.
- `git diff` of `dry-run.ts`, `dry-run.test.ts`, `lib.ts` and
  `pack-check.ts` is empty.
- `same-content.test.ts` covers gzip level 1 vs 9 (equal content, different
  bytes), a changed file, missing, extra, duplicate, type change, a type `2`
  entry, an oversized file, a symlinked tarball, an extra file in the dir,
  a bad version string, and a path with a newline.
- No new dependency, no network import in the new script.
- gitleaks on the PR commits, semgrep on the changed files, and
  `npm audit --audit-level=high`, as far as these are installed (gitleaks
  and semgrep were not on PATH at plan time).
