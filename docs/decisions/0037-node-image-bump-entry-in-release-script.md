# 0037. Node image bump: a `release.sh` entry for the step 2 build, pins in one file

- Status: Accepted
- Date: 2026-12-10
- Issue: #200

## Context

The Node image bump ([ADR 0029](0029-node-image-bump-verification.md)) runs
the `RELEASING.md` step 2 block with `MODE=image-bump` three times (once on the
old pin, twice on the new one), then checks the content with
`same-content.ts` in a container of the old image. Its `PIN()` helper reads
the pin from `git show <commit>:RELEASING.md`, the `NODE_IMAGE='...'` line.

#200 moves the step 2 block into `scripts/release/release.sh` and makes the
scripts the single source (Gate 1 decision 6: no duplicated copy-paste blocks
in `RELEASING.md`). The images move into one file,
`scripts/release/sh/pins.sh`. The bump itself is out of scope for #200, but it
must keep working: it needs a way to run the step 2 build with
`MODE=image-bump`, and a pin location to read.

## Options

1. **Keep one copy of the step 2 block in `RELEASING.md` for the bump.** No new
   entry point. But it is the duplicated block decision 6 rules out, it drifts
   from the script, and the "one Node digest everywhere" test then has two
   places to guard again.
2. **A narrow, credential-free subcommand
   `release.sh image-bump-build --ref <ref> --commit <sha> --dir <mktemp -d folder>`.**
   It runs the shared step 2 function with `MODE=image-bump` only, into a
   `mktemp -d` folder only (the same `tmp.*` under `TMPDIR` guard as the dry
   run), and needs a terminal like any live run. The `same-content.ts` block
   stays in `RELEASING.md` (no script duplicates it), with `PIN()` reading
   `scripts/release/sh/pins.sh` instead of `RELEASING.md`.
3. **A generic `release.sh build --mode <any>`.** Most flexible, but it exposes
   `MODE=release` outside Phase B and widens what a reviewer must reason
   about. Rejected.

## Decision

Option 2, chosen by the maintainer at Gate 2 of #200: the smallest entry that keeps the bump working
without a second copy of step 2.

## Consequences

- `pins.sh` holds `NODE_IMAGE`, `REDIS_IMAGE`, `GITLEAKS_IMAGE` and
  `BUILDKIT_IMAGE`, one `NAME='image:tag@sha256:...'` line each (the format
  `PIN()` reads with `sed`), then `readonly`. No other script file, and no
  `RELEASING.md` code, holds an image digest; a test enforces it.
- A bump changes one line in `pins.sh` (plus `ci.yml`'s Redis line when
  Redis is bumped), in its own reviewed PR, as before.
- The first bump after #200 merges reads both pins from `pins.sh`: the old
  `main` already has the file. A bump whose old commit predates #200 is not
  supported (none is planned).
- `pins.sh` holds nothing but comments, the pin lines and one `readonly` line
  (it is sourced). `PIN()` reads it with `sed` only, never by sourcing
  `git show` output.
- `--ref` refuses a leading `-`, must pass
  `git check-ref-format --allow-onelevel`, must be a branch or tag name, and
  must resolve to `--commit` (40 hex). The subcommand has no token prompt and runs none of the
  forbidden (tag, push, login, publish, release) commands.
- `RELEASING.md`'s bump bullets say `release.sh image-bump-build` where they
  said "run the step 2 block"; ADR 0029's procedure is otherwise unchanged.
