# State: #139 fix(release): Node image bump dry run can fail the #92 integrity check on a new image digest
- Path: fast
- Phase: merged (PR #157 merged 2026-12-01 as 504f288, release stack #154/#156/#157)
- Branch: fix/139-node-bump-integrity (stacked on #156 `fix/145-builder-recheck`, which is stacked on #154; merge bottom-up)
- PR: #157 (ready, base fix/145-builder-recheck)
- Plan approved by user: yes (Gate 2, 2026-12-01)
- Security-sensitive: yes (release supply-chain integrity: #92 guard path selection, step 2 MODE allow-list, new same-content.ts; architecture.md)
- Review rounds: 1
- Security verdict: PASS (code mode, round 1, 2026-12-01; https://github.com/MosheRW/sync-system/pull/157#issuecomment-7321191135); low advisories: lstat/readFileSync gap (unreachable: ro mounts, offline), capped gunzip result discarded and lib.ts re-decompresses uncapped (safe today)
- Gate 3: reported 2026-12-01; stacked on #156 (on #154), merge bottom-up
- Last updated by: orchestrator
- Advisories: all open low advisories ACCEPTED by the user at Gate 3 (2026-12-01); the two same-content.ts hardening gaps go into a later release-script PR (no new issue)
## Model log
- pm groom: opus (rule: Sonnet quota exhausted until 2026-12-02 17:00) → DONE
- architect plan: opus (NEXT_MODEL opus) → DONE
- security plan r1: opus (rule: security always opus) → PASS
- engineer implement: opus (rule: security-sensitive; plan said opus) → DONE
- qa review r1: opus (rule: Sonnet quota exhausted; security-sensitive shell) → PASS
- security code r1: opus (rule: security always opus) → PASS
- engineer fix r1: opus (rule: fix rounds opus) → DONE
- orchestrator verify after fold-in: release-files 113 passed + 1 skipped, lint pass (no QA re-run: test-only text check)
## Gate 2 decisions (2026-12-01)
- ADR 0029 D1: option 1, new `MODE=image-bump` (Accepted)
- ADR 0029 D2 (spec Q1): option C, content compare against an old-digest build, run in the old image (`scripts/release/same-content.ts`) (Accepted)
## Open questions
- none
## Implementation status
- Chunks 1-4 done and pushed (ADR 0029 accepted; same-content.ts + tests; step 2 `image-bump` mode; bump bullets + Known limits).
- Security controls C1-C15, M1, L1-L6 folded in (C13 advisory `--cap-drop ALL --security-opt no-new-privileges` included; L4 bounded gunzip included).
- Checks green: `node --test "scripts/release/*.test.ts"` (156), release-files vitest (110 + 1 Windows skip), `pnpm lint`, `pnpm typecheck`.
- Not exercised live: no docker run (per plan); `same-content.ts` was run on the host against two real `pnpm pack:check` outputs (`same-content: ok`).
## Deviations from plan
- Bump setup does not export `V` (step 2 needs it only for the default `REF`, which the bump always sets); `REL` is unset at the end with the others.
- Old pin extracted with `sed -n` instead of `grep -m1 | cut` (no SIGPIPE under `pipefail`; anchored at the unindented pin line, so the doc's own pattern text cannot match). The new pin is read the same way from `M`.
- The comparison block also checks `HEAD = M` and a clean tree, so the mounted script and versions are the committed bump.
- `docs/conventions.md` had no ADR-number note; added one line ("The next free ADR number is 0030.") under the intro.
- Folded in QA r1 advisory (PR #157 comment 7321400764): new test pins every literal `node:24@sha256:` digest in RELEASING.md (at least 4) to one value, so the bump's old pin and the step 2 build pin cannot drift (57fe487).
## QA verdict (round 1)
- PASS at 82b1b13 (https://github.com/MosheRW/sync-system/pull/157#issuecomment-7321400764): checks 4/4 (node --test 156/156, release-files vitest 112 + 1 skip, lint, typecheck); AC 8/8 met; C1-C15, M1, L1-L6 present. No CI on PR branches (ADR 0018).
- Advisory (non-blocking): no test asserts that every `node:24@sha256:` digest in RELEASING.md is equal (the bump's `PIN` reads the line 141 pin, the old build uses step 2's).
