# State: #185 feat: finished button
- Path: full
- Phase: merged
- Branch: feat/185-finished-button
- PR: #188
- Plan approved by user: yes (Gate 2, 2026-12-08)
- Security-sensitive: yes
- Review rounds: 2
- Last updated by: pm
- Merged: PR #188 merged by the user on 2026-12-10 as e1600da
- QA verdict (round 1, 046b6cc): PASS (host checks + RELEASING.md step 2 MODE=check in Docker with Redis all pass; 34/34 criteria met)
- QA verdict (round 2, f0c58db): PASS (diff since round 1 is tests + STATE.md only; host lint, typecheck, server + reader tests pass; round-1 Docker MODE=check at 046b6cc still covers it; 34/34 criteria met)
- QA Docker check (2372c79): PASS (RELEASING.md step 2 MODE=check, node:24 + redis:7.2.17-alpine sidecar, SYNC_TEST_REDIS_URL set; audit clean; lint, typecheck, build, smoke ok; tests: protocol 220, sync-server 2697 + 2 skipped (159 files, 28 redis files all pass), client 594, react 234, reader 2103, scripts 175; first attempt hit a Docker engine 500 on network create, retry green)
## Model log
- pm grooming: sonnet (default) → DONE
- designer: sonnet (NEXT_MODEL from pm; small UI) → DONE
- designer update: sonnet (default) → DONE
- architect: opus (NEXT_MODEL + rule: protocol/security) → DONE
- security plan: opus (rule) → PASS
- engineer implement: opus (rule: security-sensitive; architect Implementer model) → DONE
- qa: opus (NEXT_MODEL; security-sensitive, 5 packages) → PASS
- security code: opus (rule) → PASS
- engineer fix: opus (rule: fix round) → DONE (Gate 3 advisory fixes: security low #1 in 5156b72, QA note #1 in 48495f6; tests only, no bug found)
- qa round 2: opus (rule: round 2) → PASS
## Open questions
- none
## Gate 2 decisions (2026-12-08)
- ADR 0039 A1 accepted; "in memory" includes the ephemeral Redis store (security F3); documented in the operator guide
- Security F1: per-group press cap 20/s per group per instance, before the lock, `RATE_LIMITED` with only `retryAfterMs` (amends Gate 1 decision 3)
- Security F2: count always shown when total > 0 (no hiding below 2); small-group limit documented (C13)
- "Silently ignore" while off = plain `finished.ack` with `finished: false`
## Deviations from plan
- Chunk 2: the new rows in `docs/protocol.md` tables went in with the protocol chunk (the protocol-doc test enforces them); the notes followed in chunk 13.
- Chunk 4: `GroupActions` test doubles updated; new error texts in `ws/error-messages.ts` (one per request kind and code: finished.set, finished.enable, finished.disable).
- Chunk 6: the leader-controls limiter count in its test went from 5 to 6 (the switch limiter).
- Chunk 7: the server test client keeps `finished.count` frames in their own queue, so existing leader frame-order tests are unchanged. The Redis "flags gone with the group" test lives in the new `finished.redis.test.ts`, not `redis-privacy`. The trailing count always sends the re-read value (no dedup against this instance's last value, which would be wrong with several instances).
- Chunk 5: the pid is pruned on attach in `enterRoster`, and the store `patch` keeps flags limited to members as an invariant.
- Chunk 8: after a demotion the client may not know the round; `setFinished` retries once with the server's round from the ack in that case only.
- Chunk 9: the React README row for `useFinished` went in with the hook (the README drift test requires every export); the paragraph followed in chunk 13.
- Chunk 10: `GroupReading` keeps the page on screen as state (`viewIndex`) for the "on the group's page" rule; `LeaderAction` gains `finishedSwitch` for the switch's error line.
- Chunk 11: page moves now pass `{ keepFinished: false }` explicitly (through `keepFinishedFor`); two exact-call tests (`following`, `flags`) were updated.
