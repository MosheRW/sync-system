# Spec: #146 + #148 release-flow test tidy (grouped fast-path run)

- Issues: https://github.com/MosheRW/sync-system/issues/146 (primary),
  https://github.com/MosheRW/sync-system/issues/148
- Path: fast
- Branch: `fix/146-148-release-test-tidy`
- The PR body must carry both `Closes #146` and `Closes #148`.

## Part A: #146 include ignored files in the R3/R4 reader clean-tree checks

### Problem
Step 6 (server image) checks the clone with
`git -C "$D/src" status --porcelain --ignored`, so ignored files such as a
stray `node_modules/` or `.env` make the clone "not clean". The reader
flow does not: R3 (check the image, `RELEASING.md` ~L905) and R4 (push the
image, ~L970) use `status --porcelain` without `--ignored`, so ignored files
in the build context would pass the check and reach the build. Raised in
the #108 review; left out of #122 on scope grounds.

### Acceptance criteria
- [ ] R3's clean-tree check is `[ -z "$(git -C "$D/src" status --porcelain --ignored)" ]`.
- [ ] R4's clean-tree check is `[ -z "$(git -C "$D/src" status --porcelain --ignored)" ]`.
- [ ] A test pins that no reader code block (R3/R4) in `RELEASING.md` contains
      `status --porcelain)` on the `$D/src` clone, i.e. without `--ignored`.
- [ ] The R3/R4 error messages (`the clone is not clean`) and the check's
      position (before `docker buildx build`) are unchanged.
- [ ] The two #77 reader tests in `apps/sync-server/test/release-files.test.ts`
      that pin the old text (the check-block `toContain`, ~L1362, and the
      clean-check ordering `indexOf`, ~L1384) use the `--ignored` form and
      still assert the same ordering.
- [ ] The step 6 checks (~L548, ~L645) are unchanged.
- [ ] `release-files` tests and the usual repo checks pass.

### Out of scope
- The builder re-check before `docker buildx build` (#108 L-2, separate issue).
- The `git status --porcelain` check on the main checkout in earlier steps (~L296).
- Any other reader-flow change.

## Part B: #148 select the step 6 push block by `--push` in the #90 empty-REL test

### Problem
In `apps/sync-server/test/release-files.test.ts`, the #90 test "refuses an
empty REL in both step 6 blocks, before the clone is touched (control 4)"
(~L616) selects the push block with
`all.find((lines) => at(lines, 'docker buildx build ') > -1)`. The check
block's `docker buildx build --platform linux/amd64 --load` matches first,
so the push-side assertions re-check the check block. #122's test (~L672)
already selects by ` --push`. Dependency PR #143 is merged into main.

### Acceptance criteria
- [ ] The #90 test selects the push slice by ` --push`; the slice contains
      `--push` and does not contain `--load` (asserted in the test).
- [ ] The test asserts the check slice and the push slice are different blocks.
- [ ] The push-side guard assertion (`at(push, guard)`) itself fails if the
      push block's #90 guard
      (`[ -n "${REL:-}" ] && [ "${IMG:-}" = "$REL/image" ] || ...`) is
      removed from `RELEASING.md` step 6 (not only the step-wide count of 2).
      Verified locally by removing the guard, then restoring it; no
      `RELEASING.md` change is committed for Part B.
- [ ] No other assertions in the test change.
- [ ] `release-files` tests pass.

### Out of scope
- Any change to `RELEASING.md` for Part B, or to #122's test.
- Refactoring the other step-6 block selectors.

## Open questions
none
