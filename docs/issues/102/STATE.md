# State: #102 test(server): wrong-password AC4 test fails against a Redis without a password
- Path: fast
- Phase: validation
- Branch: test/102-wrong-password-passwordless
- PR: #105
- Plan approved by user: yes (Gate 2, 2026-11-26)
- Security-sensitive: no
- Review rounds: 1
- Last updated by: qa
## Model log
- pm groom: sonnet (default) → DONE
- architect plan: opus (NEXT_MODEL) → DONE
- engineer implement: sonnet (Implementer model) → DONE
- qa review r1: sonnet (NEXT_MODEL) → PASS
## QA verdict
- Round 1: PASS (AC 3/3 met; both Redis setups 4/4; lint, typecheck, build pass; release-files L11 fails identically on origin/main)
## Open questions
- (resolved in architecture.md: test-only fix with a dedicated ACL user; product change rejected)
## Deviations from plan
- none (pre-existing, not from this diff: on a loaded Windows machine release-files L11, redis-lazy-load, heartbeat, multi-process/multi-cluster and the exit-1 child test (#98) fail identically with the origin/main version of the test file)
## Gate 2 decisions
- Plan approved by user (2026-11-26): test-only fix (ACL user in the wrong-password AC4 test). Product change rejected.
- Engineer starts now, without waiting for PR #98 (#87) (user decision, 2026-11-29); origin/main already merged into this branch. The change stays inside lines 81-97 of the test file to avoid conflicts with #98.
