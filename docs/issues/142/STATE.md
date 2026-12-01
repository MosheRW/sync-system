# State: #142 build(deps): bump cross-spawn to >=7.1.0 (GHSA-ghv9-86vm-4v8m)
- Path: fast
- Phase: architecture
- Branch: build/142-cross-spawn
- PR: none
- Plan approved by user: no
- Security-sensitive: yes (dependency change)
- Review rounds: 0
- Last updated by: architect
## Model log
- pm groom: opus (rule: Sonnet quota exhausted until 2026-12-02 17:00) → DONE
## Open questions
- Lockfile refresh only, or also a `pnpm.overrides` pin `>=7.1.0 <8`? Architect recommends refresh only (verified: resolves 7.1.2, audit clean); user decides at Gate 2
## Deviations from plan
- none
