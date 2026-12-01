# Spec: #145 fix(release): re-check the builder image right before `docker buildx build`

Issue: https://github.com/MosheRW/sync-system/issues/145
Path: fast. Type: fix. Follow-up to #108 / #122 (security advisory L-2, see `docs/issues/108/security.md`).

**Stacked PR:** stacked on #154 (`fix/146-148-release-test-tidy`), merge bottom-up (#154 first, then this one).

Note: the issue text predates #146. R4's clean-tree check now uses
`git status --porcelain --ignored`, and line numbers in `RELEASING.md` and
`apps/sync-server/test/release-files.test.ts` may have moved. At the time
of grooming (base `fix/146-148-release-test-tidy`): step 6 push block
pre-prompt check at `RELEASING.md` ~L655-662, last `unset T` L672, build
L673; R4 last `unset T` L996, build L997; the checks-count pin
`toHaveLength(6)` at `release-files.test.ts` ~L1129.

## Problem
Both multi-platform push blocks in `RELEASING.md` (step 6, server image;
R4, reader image) check that the `sync-release` builder runs the pinned
BuildKit (`RUN=` read + `[ "$RUN" = "$BK" ]` compare) **before** the token
prompts. The credentials only reach BuildKit later, at
`docker buildx build --push`. If `buildx_buildkit_sync-release0` is removed
or replaced while the maintainer types the tokens, buildx recreates it from
the stored builder config at build time, and the build can run on a
BuildKit that was never checked (TOCTOU, low severity).

## Acceptance criteria
- [ ] AC1. Step 6's push block re-reads the running BuildKit image with
  `RUN="$(DOCKER_CONFIG="$HOST_CFG" docker inspect --type container -f '{{.Config.Image}}' buildx_buildkit_sync-release0 | tr -d '\r')" || RUN=''`
  (no `--bootstrap`) and compares it exactly to `$BK`; the re-check is the
  last command(s) before `docker buildx build --builder sync-release`, after
  the last `unset T`.
- [ ] AC2. R4's push block has the same re-check at the same position,
  byte-identical to step 6's.
- [ ] AC3. On a mismatch or an empty `RUN`, the re-check prints only image
  references plus the "run `docker buildx rm sync-release` and create the
  pinned builder again (step 6)" message, and exits non-zero before
  `docker buildx build` runs.
- [ ] AC4. The pre-prompt check (single-node assertion, `--bootstrap`
  inspect, `RUN=` read, compare) is unchanged and still comes before the
  first `read -rs -p` token prompt in both blocks.
- [ ] AC5. No `DOCKER_CONFIG` export or reassignment is added; the re-check
  uses only the per-command `DOCKER_CONFIG="$HOST_CFG"` prefix. No token
  value is printed.
- [ ] AC6. `apps/sync-server/test/release-files.test.ts`: #108's
  checks-count pin (`toHaveLength(6)`) is updated to the new count with a
  comment pointing to #145, and a new test pins that in both push blocks the
  re-check sits after the last `unset T` and directly before
  `docker buildx build`.
- [ ] AC7. The "identical checks in both push blocks" test (#108, C1, C6)
  still passes for step 6 and R4.
- [ ] AC8. The step 6 and R4 prose says the builder is checked again right
  before the build.
- [ ] AC9. Release-files tests and the usual repo checks pass.

## Out of scope
- The R3/R4 clean-tree `--ignored` change (done in #146, already on the base branch).
- Advisory L-3 (Docker context / endpoint targeting).
- Any change to the step 6 REL/IMG guards (#122).
- `docs/roadmap.md`.

## Open questions
- Should the re-check also repeat the single-node assertion
  (`buildx inspect sync-release`, #108 C3), or only the `RUN=`/compare as
  advised in L-2? Architect to recommend; user decides at Gate 2. The
  answer changes the new checks count in AC6.
