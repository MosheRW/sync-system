# State: #180 chore: reader fonts: address #176 review advisories
- Path: fast
- Phase: validation
- Branch: chore/180-reader-fonts-advisories
- PR: #181
- Plan approved by user: yes (Gate 2, 2026-12-07)
- Security-sensitive: yes
- Review rounds: 2 (fix round 1: Gate 3 advisories, user chose to fix now)
- Last updated by: qa
- QA verdict (round 1): PASS
- QA verdict (round 2): PASS
## Model log
- pm groom: sonnet (default) → DONE
- architect plan: opus (NEXT_MODEL) → DONE
- security plan: opus (rule) → PASS
- engineer implement: opus (rule: security-sensitive) → DONE
- qa review r1: opus (NEXT_MODEL) → PASS
- engineer fix: opus (rule: fix round) → DONE
- qa review r2: opus (rule: round 2) → PASS
## Open questions
- Item 3 CSP narrowing: feasible, planned (architecture.md section 3).
- PR base: feat/176-reader-fonts (stacked on #178); retarget to main after #178 merges.
## Deviations from plan
- Fix round (Gate 3): staging/backup dirs ignored in the root `.gitignore`
  (`apps/reader/.fonts-staging-*/`, covers `-previous`); cleanup noted in
  `apps/reader/fonts/README.md`; ADR 0034 "origins" reworded to "sources".
- A1, A2 added at Gate 2 (user decision, 2026-12-07); A3 kept as-is.
  - A1: each font download has a 2-minute total time limit
    (`AbortSignal.any([abort controller, AbortSignal.timeout])`, injectable
    as `downloadTimeoutMs`); fails with `download timed out: <url>`. Commit
    `fix(reader): time out a stalled font download`. The timeout is mapped
    by a promise `.then(onOk, onErr)` helper, not a `catch` block, so R4's
    "only catch in `download` is around `reader.cancel()`" still holds; any
    non-timeout rejection is rethrown unchanged.
  - A2: `writeFonts()` copies `apps/reader/fonts` to a sibling staging dir,
    writes there, then swaps it in with two renames (rolls back if the second
    fails; keeps the backup and names it if even the rollback fails).
    Commit `fix(reader): stage the font tool's output before swapping it in`.
    Tests use temp dirs only. Documented in `apps/reader/fonts/README.md`.
- Extra failure message `empty response: <url>` (planned in architecture
  section 2) and `<slug>: no licence text was built` (replaces a non-null
  assertion in the write phase).
- Docs chunk also documents A1/A2 in `apps/reader/fonts/README.md`.
