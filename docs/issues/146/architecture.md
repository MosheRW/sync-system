# Architecture: #146 + #148 release-flow test tidy (fast path)

Spec: [spec.md](spec.md). One branch, one PR, closes #146 and #148.

## Repo layout
- Layout: `monorepo` (pnpm workspaces: `apps/*`, `packages/*`; no submodules).
- Affected: root `RELEASING.md` (doc only) and `apps/sync-server`
  (test file only). No other package or repo.
- Checks: root `pnpm lint` (release lint, prettier, link check) and
  `pnpm typecheck`; in `apps/sync-server`: `pnpm vitest run test/release-files.test.ts`.

## Decisions
Decisions: none open.

## Approach
### Part A (#146)
- `RELEASING.md` L905 (R3) and L970 (R4): change
  `status --porcelain)` to `status --porcelain --ignored)` on the
  `git -C "$D/src"` line. Nothing else on those lines changes (message
  `the clone is not clean`, position before `docker buildx build` / before
  `docker login`). This makes R3/R4 match step 6 (L548, L645), which stay as
  they are.
- Safe for the flow: R3 removes and re-clones `$D/src` right before the
  check, and neither R3 nor R4 writes into `$D/src` (the build reads the
  context, `checked` lives in `$D`), so a fresh clone has no ignored files.
- `apps/sync-server/test/release-files.test.ts`, reader `describe` (#77):
  - L1362 (`checks the image from a fresh clone ...`): `toContain` uses the
    `--ignored` form.
  - L1384 (`pushes only a checked clone ...`): `indexOf` uses the
    `--ignored` form; the `guard/head/clean < login` loop is unchanged.
  - New assertion (in the R3 test or a new small `it` in the same
    describe): for both `checkBlock` and `pushBlock`,
    `expect(block).not.toMatch(/git -C "\$D\/src" status --porcelain\)/)`,
    mirroring the step 6 assertion at L837. Scoped to `$D/src` so the
    main-checkout check (L296, out of scope) is never matched.

### Part B (#148)
In the #90 test at ~L616 only:
- Replace the push selector with the #122 one (L672):
  `all.find((lines) => lines.some((line) => line.includes(' --push'))) ?? []`.
- Add, right after the selectors:
  - `expect(push.some((l) => l.includes(' --push')), '--push').toBe(true)`
  - `expect(push.some((l) => l.includes('--load')), 'no --load').toBe(false)`
  - `expect(all.indexOf(push), 'push block').not.toBe(all.indexOf(check))`
    (plus both indexes `> -1`; the `?? []` fallback would give -1).
- All existing assertions stay byte-identical (spec: no other change).
- Note for the local AC check: the step-wide count assertion
  (`sixth.split(guard).length - 1 === 2`) runs first and would fail first
  when the push guard is removed. To show the push-side `at(push, guard)`
  assertion fails on its own, temporarily remove the guard on step 6 push
  block line (`RELEASING.md` step 6, second `sh` block) **and** temporarily
  skip the count line, run the test, confirm the failure is labelled with
  the guard text from `at(push, guard)`, then restore both. Nothing of this
  is committed. Record the observed failure in the PR or STATE.md.

Alternatives rejected: a shared block-selector helper for all step 6 tests
(spec out of scope); regex over the whole reader section for Part A (works,
but per-block is clearer and matches L837).

## Files
- `RELEASING.md`: R3 L905 and R4 L970 add `--ignored`.
- `apps/sync-server/test/release-files.test.ts`: update L1362, L1384; add the
  no-`status --porcelain)` reader assertion; #90 test push selector and three
  new assertions.

## Contracts / data / Docker
- Data model: none. Contracts: none.
- Docker impact: none (the Dockerfiles and compose files are untouched; the
  runbook check gets stricter).

## Docs impact
`RELEASING.md` is the change itself (Part A). No README, CHANGELOG,
conventions or ADR change; `docs/roadmap.md` is not touched.

## Risks / edge cases
- A maintainer whose `$D/src` gained ignored files between R3 and R4 now
  gets `the clone is not clean` in R4; the fix is to re-run R3, which
  re-clones. This is the intended behaviour (same as step 6).
- Prettier: the edited lines are inside `sh` fences; keep the line format
  so `pnpm lint` stays green.

## Security
Security-sensitive: no
- The change tightens an existing release-runbook guard (ignored files can
  no longer slip into the reader build context) and edits tests. No auth,
  endpoints, message handlers, user data, secrets handling, crypto, PII or
  dependency changes. The credential/login lines of R4 are not touched.

## Implementer model
Implementer model: sonnet
Reason: two one-token doc edits and test edits that copy existing patterns
(`release-files.test.ts` L672 selector, L837 assertion); no open decisions.
(Orchestrator note: Sonnet quota may be exhausted; Opus is fine.)

## Test plan
| AC | Verification |
|----|--------------|
| A1/A2 R3/R4 use `--ignored` | updated L1362 / L1384 assertions pass |
| A3 no `$D/src` `status --porcelain)` in R3/R4 | new `not.toMatch` assertion; fails if `--ignored` is dropped (check locally) |
| A4 messages and order unchanged | L1384 ordering loop; diff shows only `--ignored` added |
| A5 #77 tests updated | the two edits above |
| A6 step 6 unchanged | diff; existing L835-L837 assertions pass |
| B1 push slice by `--push`, no `--load` | new assertions |
| B2 slices differ | new `indexOf` assertion |
| B3 push guard assertion fails alone | local remove-and-restore check described above |
| B4 no other assertion changes | diff review |
| all | `pnpm vitest run test/release-files.test.ts` (apps/sync-server), root `pnpm lint`, `pnpm typecheck` |

Not run: the Redis suites (another session owns the Redis load work).

## Implementation chunks
1. `fix(release): include ignored files in the R3/R4 reader clean checks`
   (RELEASING.md + the L1362/L1384 test updates, so every commit is green)
2. `test(release): pin --ignored on the reader R3/R4 clone checks`
   (the new `not.toMatch` assertion)
3. `test(release): select the step 6 push block by --push in the #90 test`
   (Part B; trailer `Refs: #148`)

No separate docs chunk: the doc change is chunk 1.
