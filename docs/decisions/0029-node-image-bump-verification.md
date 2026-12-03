# 0029. Verifying a Node image digest bump

- Status: Accepted
- Date: 2026-12-01
- Issue: #139

## Context

`RELEASING.md` pins the `node:24` build image by digest. ADR 0020 set the
bump procedure: run the step 2 block twice on the new digest, require
identical `INTEGRITY.txt` files, record them as the new baseline, and never
compare them with the old digest's values, because a new image can ship a
different zlib, so the tarball bytes change while their content does not.

The procedure runs step 2 with `MODE=dry-run`. Since #92 that mode runs
`pnpm release:dry-run`, which asks the npm registry about each version and
compares the local sha512 with the published `dist.integrity`. Between
releases the versions are already on npm, so a zlib-only change fails the
bump with `local sha512-... differs from the published ...`. The maintainer
has no green path for a digest-only bump (#139).

Constraints (spec #139 AC4, AC5): the #92 guard keeps its behaviour in every
mode that uses it; any way around the comparison is explicit, reachable only
from the bump procedure, never a default or an error fallback, and never
selectable by `MODE=release`.

Two decisions follow: how the bump procedure avoids the registry comparison
(D1), and what, if anything, replaces it as a check on content (D2, the
spec's Q1).

## D1. How the bump avoids the registry comparison

1. **A new step 2 mode, `MODE=image-bump` (recommended).** The container
   runs the same commands as `MODE=release` (`pnpm pack:check --out /out`,
   all checks first) and the host copies `/out` and prints the lines, as for
   release and dry-run. `release:dry-run` and `dry-run.ts` are not touched.
   - Pros: the #92 guard code does not change at all; nothing is skipped
     inside it. The mode has to be typed; the default stays `release`; the
     `case` allow-list rejects typos. A leftover `MODE=image-bump` in a Phase B
     shell runs exactly the release commands, so it cannot weaken a release.
     Step 6's dry-run folder guard accepts a `mktemp -d` `REL` only with
     `MODE=dry-run`, so the bump mode cannot reach the push path with a
     throwaway folder.
   - Cons: one more mode to document and test.
2. **Reuse `MODE=release` in the bump procedure.**
   - Pros: no new mode.
   - Cons: the bump reads as a release step and looks like Phase B; tests
     cannot tell the two uses apart.
3. **A flag or env var on `release:dry-run` that skips the lookup.**
   - Cons: changes the guard code; an env var can leak in from a shell or
     CI; it is a "skip" inside the very check #92 added. Rejected under AC5.

## D2. What checks content on a digest bump (spec Q1)

The step 2 build still runs install, audit, lint, typecheck, all tests,
build and smoke on the new digest in every option.

1. **A. Two runs on the new digest only.** `diff` of the two
   `INTEGRITY.txt` files, as today.
   - Pros: no new code; the shortest bump.
   - Cons: proves only that the new image packs deterministically. Nothing
     checks the claim in "Known limits" that the content stays the same. A
     new image that changes the packed files (a regression) gives two
     identical runs and passes. The first packages release on the new digest would publish
     those files.
2. **B. Content comparison against the published npm tarballs.** Pack the
   latest released tag on the new digest, download the published tarballs,
   verify them against `dist.integrity`, unpack both, and compare file list,
   types and per-file hashes.
   - Pros: compares with what users actually installed.
   - Cons: new network code that downloads and unpacks untrusted gzip/tar
     (size and decompression caps, path handling), which widens the #92
     surface; needs the released tag as the source, not the bump branch; a
     registry outage blocks the bump. Needs its own plan and security review.
3. **C. Content comparison against an old-digest build, checked by the old
   image (recommended).** Before replacing the digest, run step 2 with
   `MODE=image-bump` once on the current pin (on `main`) and keep its
   `out` folder. After the two new-digest runs, a new script
   `scripts/release/same-content.ts` compares the old and new tarballs per
   package: the unpacked entry list, each entry's type, and each file's
   sha512. It runs in a container of the **old**, already trusted image with
   `--network none`, read-only mounts and a read-only root, so the image
   under test does not grade its own output. It prints one
   `<file> content-sha512-...` line per tarball (recorded in the PR) and,
   on a difference, the paths that differ, and exits non-zero.
   - Pros: turns the "content stays the same" claim into a machine check; no
     network and no untrusted input (only tarballs this procedure built);
     ignores zlib-only differences by design (AC3); catches a new image that
     unintentionally changes the packed files (a regression check).
   - Cons: one more full step 2 run on the old digest (about as long as each
     new run); a small new script and test. A legitimate Node change that
     alters the build output would stop the bump; that is a real finding to
     review, not a false alarm. It trusts the old image, which was the
     release image until now. It is not a defence against a hostile image:
     the minimal tar reader (`readTarball`) ignores pax `size`/`linkpath`,
     header checksums and `linkname`, so a crafted tarball could read as
     identical here and differently to npm, and an image could behave
     honestly at bump time only. The provenance and attestation checks stay
     the defence against a tampered image.

## Decision

Decided by the maintainer at Gate 2 (2026-12-01).

D1: option 1, `MODE=image-bump`. D2: option C, content comparison against an
old-digest build, run in the old image. Together they give the bump a green
path without touching the #92 guard, and keep a content-level check that
does not depend on gzip bytes or the network. C is a regression check that
the new image packs the same content; the provenance checks of the pinned
image remain the defence against a tampered image.

## Consequences

- `RELEASING.md` step 2 accepts `release|dry-run|check|image-bump`; only the
  Node image bump procedure sets `MODE=image-bump`. The Dry run (QA) keeps
  `MODE=dry-run` and the #92 registry check unchanged.
- The bump procedure: one old-digest run, two new-digest runs, the `diff`
  of the two new `INTEGRITY.txt` files (the new baseline, as in ADR 0020),
  and the `same-content.ts` check in the old image. Nothing compares sha512
  values across digests or with `dist.integrity`.
- The next packages release (with a version bump) publishes tarballs built
  on the new digest; the #92 check applies again from the first version
  published on it. Until then, a Dry run (QA) on a commit whose versions
  are already on npm fails the #92 comparison (zlib bytes); run QA dry runs
  on the release PR, where the versions are not published yet. The guard is
  not changed.
- This refines the bump procedure of ADR 0020 (which stays accepted).
