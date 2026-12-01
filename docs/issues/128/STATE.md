# State: #128 fix(release): run reader R2 checks without the npm packages dry run (follow-up to #77)
- Path: fast
- Phase: merged (PR #140 merged 2026-12-01 as 22264c6, stack #144)
- Branch: fix/128-reader-r2-check-mode
- PR: #140
- Plan approved by user: yes (2026-12-01)
- Security-sensitive: no
- Review rounds: 1
- Last updated by: pm
## Model log
- pm grooming: opus (rule: Sonnet quota exhausted; default sonnet) → DONE
- architect plan: opus (default; NEXT_MODEL opus) → DONE
- engineer implement: opus (rule: Sonnet quota exhausted; plan said sonnet) → DONE
- qa review r1: opus (rule: Sonnet quota exhausted; default sonnet) → PASS
- QA verdict (round 1): PASS, 7/7 criteria met; cross-spawn audit failure judged pre-existing and out of scope (follow-up issue advised)
- security code r1: opus (rule: security always opus) → PASS (A1 medium cross-spawn pre-existing; A2 low)
## Open questions
- `pnpm audit --audit-level=high` in the step 2 block fails on 2026-12-01: critical GHSA-ghv9-86vm-4v8m in `cross-spawn@7.0.6` (via eslint; patched >=7.1.0). Same lockfile as main, so it blocks every step 2 run (release, dry-run, check, R2) until fixed. Needs a dependency change outside this plan (follow-up issue). The manual check/dry-run verifications used a scratch copy of the block that only tolerated the audit failure.
## Deviations from plan
- The check-branch test also asserts the `check` branch never touches `/out` (small extra assertion).
- Server tests ran against a `redis:7` container on host port 6390 (local Redis 3.0 holds 6379); `SYNC_TEST_REDIS_URL=redis://localhost:6390`.
- The worktree needed `pnpm install --frozen-lockfile` (stale node_modules lacked `yaml`); no lockfile change.
