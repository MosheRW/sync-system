# State: #146 fix(release): include ignored files in the R3/R4 reader clean-tree checks
- Path: fast
- Phase: merged (PR #154 merged 2026-12-01 as 504f288, with #148; release stack #154/#156/#157)
- Branch: fix/146-148-release-test-tidy
- PR: #154
- Plan approved by user: yes (Gate 2, 2026-12-01, no changes)
- Security-sensitive: no
- Review rounds: 1
- QA verdict: PASS (round 1, 2026-12-01; https://github.com/MosheRW/sync-system/pull/154#issuecomment-7316972705)
- Security verdict: PASS (code mode, round 1, 2026-12-01; https://github.com/MosheRW/sync-system/pull/154#issuecomment-7316809989); low advisories A1 (cross-spawn via eslint, resolved on main by #142 / PR #155) and A2 (gitleaks/semgrep not installed)
- Gate 3: reported 2026-12-01; bottom of the release-file stack (#145, then #139 stack on this branch)
- Last updated by: orchestrator
- Grouped run: also covers #148 (test(release): select the step 6 push block
  by --push in the #90 empty-REL test). The PR closes both: `Closes #146`,
  `Closes #148`.
- Advisories: all open low advisories ACCEPTED by the user at Gate 3 (2026-12-01)
## Model log
- pm groom: opus (rule: Sonnet quota exhausted until 2026-12-02 17:00) → DONE
- architect plan: opus (rule: Sonnet quota exhausted; NEXT_MODEL was sonnet) → DONE
- engineer implement: opus (rule: Sonnet quota exhausted until 2026-12-02 17:00; plan said sonnet) → DONE
- qa review r1: opus (rule: Sonnet quota exhausted; NEXT_MODEL was sonnet) → PASS
- security code r1: opus (rule: security always opus) → PASS
## Open questions
- none
## Deviations from plan
- Chunk 2: the R3/R4 `not.toMatch` assertion is a new small `it`
  (`counts ignored files in the R3/R4 clone checks, like step 6 (#146)`)
  in the reader describe, one of the two options the plan allowed.
- Chunk 3: Prettier wrapped the two new `push.some(...)` assertions over
  several lines; the content is as planned.
## Local checks (not committed)
- A3: with `--ignored` dropped from R3 (RELEASING.md L905) locally, the new
  #146 `it` failed, and so did the L1362 `toContain`. Restored.
- B3 (#148): with the step 6 push block guard (RELEASING.md L640) removed
  and the step-wide count line (`sixth.split(guard).length - 1 === 2`)
  commented out locally, the #90 test failed at the push-side
  `expect(at(push, guard), guard).toBeGreaterThan(-1)` (L641 in the committed file), labelled
  with the guard text: `[ -n "${REL:-}" ] && [ "${IMG:-}" = "$REL/image" ]
  || { echo 'set REL and IMG (Phase B setup)'; exit 1; }: expected -1 to be
  greater than -1`. The #122 push-block test and the #81 count test
  failed too, as expected. Both files restored; nothing committed.
