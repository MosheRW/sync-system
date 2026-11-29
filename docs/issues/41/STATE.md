# State: #41 fix(server): share join-attempt limits across instances through redis
- Path: fast
- Phase: ready-to-merge
- Branch: fix/41-shared-join-limits
- PR: #97
- Plan approved by user: yes
- Security-sensitive: yes
- Review rounds: 2
- Last updated by: orchestrator
## Model log
- pm grooming: sonnet (default) → DONE
- architect plan: opus (rule: security-sensitive) → DONE
- security plan: opus (rule) → PASS
- engineer implement: opus (architect Implementer model) → DONE
- qa review: sonnet (NEXT_MODEL) → PASS
- security code: opus (rule) → PASS (0 findings; open low S1, S4/S5 in #99)
- engineer fix: opus (rule: fix round) → DONE
- qa review round 2: opus (rule) → PASS (merges and ADR 0024→0025 renumber verified; lint/typecheck/build pass; tests: only L11 plus load-dependent redis-mode timing flakes, same on main; main moved to 8722bea, merges cleanly)
- security code round 2: opus (rule) → PASS (0 findings)
## Gate 2 decisions (user)
- ADR 0025 (decided as 0024, renumbered): option 1, fail closed with `1001` (as ADR 0014); ADR reworded per security S2 (a timed-out script may still have charged one attempt).
- Docs scope: fix all stale lines here (the multiplication note, the "Several instances" table row, operator guide line ~496 keeping "token-check" per S5, the "Known limits of 1.0.0" bullet); stay outside PR #93's hunk (lines ~520-530).
- Follow-up issue for the per-app wrong-door budget and `tokens.check` (still per instance): opened as #99, not in this PR.
- Security S6 folded in (limit <= 10,000 and window <= 1 h, checked in TS and in the script); S1 documented in the operator guide (NTP), the optional clock-difference warning not built.
## Open questions
- none
## Deviations from plan
- The two-instance sharing check also exists at store level in `test/join-budget.redis.test.ts` (besides the two-server test), and the script rejects `limit` > 10,000 and `windowMs` > 1 h too (S6 in Lua as well as TS).
- `RedisJoinBudget` passes `floor(now)` (an integer) to the script; the server clock is integer milliseconds, so the parity with the memory budget holds.
- Operator guide table: added a row "Wrong door codes per app (60 a minute): Per instance" (JB9 / S4) next to the split join rows; the NTP note sits in the "Several instances" paragraph, not in the NTP bullet near PR #93's hunk.
- Main merged in twice (`ceae708` at `2bd8bfe`, `62e0604` at `a8f15d7`, plain merge commits): #58 (PR #76) took ADR number 0024 for secrets-from-files, so the join-budget ADR moved to `docs/decisions/0025-join-budget-while-redis-is-unreachable.md` (`b17743e`). Every reference meaning the join-budget ADR now says 0025 (code comments, `join-budget.redis.test.ts`, the `repo-hygiene.test.ts` comment, `docs/conventions.md`, `docs/operator-guide.md`, `docs/issues/41/*.md`, including the planned chunk 1 commit name in `architecture.md`, which was committed as `accept 0024`); references to ADR 0024 secrets-from-files are unchanged. The changeset never named the ADR.
