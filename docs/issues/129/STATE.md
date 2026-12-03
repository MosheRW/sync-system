# State: #129 chore(release): release the fixed group (next version)
- Path: fast
- Phase: validation
- Branch: chore/129-release-next
- PR: #167 (draft, base `chore/164-review-findings` / #165)
- Plan approved by user: yes (Gate 2, 2026-12-03, version 1.1.0)
- Security-sensitive: no
- Review rounds: 2
- Last updated by: qa
- Stack: stacked on #165, merge bottom-up: #166 -> #165 -> #167
## Model log
- pm groom: sonnet (default) → DONE
- architect plan: opus (default) → DONE
- engineer implement: sonnet (architect Implementer model) → DONE
- qa validation round 1: sonnet (NEXT_MODEL) → FAIL (roadmap #129 line garbled; architecture merge-order wording)
- engineer fix round 1: opus (rule: fix rounds opus) → DONE
- qa validation round 2: opus (rule: round 2 opus) → PASS
## Open questions
- none (version decided at Gate 2: 1.1.0)
## Deviations from plan
- `apps/sync-server/test/release-files.test.ts` hard-coded 1.0.0 for the four group packages; updated to 1.1.0 (still checks the 1.0.0 changelog entry).
- Merge order: the `origin/chore/164-review-findings` and `origin/build/163-ws` merges came before the bump; `origin/main` was merged after the bump and docs commits (reader stack merged late). No reader files touched by changesets.
