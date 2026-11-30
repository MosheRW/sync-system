# State: #99 fix(server): share the per-app wrong-door budget and tokens.check limit across instances
- Path: fast
- Phase: implementation
- Branch: fix/99-shared-door-limits
- PR: #120
- Plan approved by user: yes
- Security-sensitive: yes
- Review rounds: 0
- Last updated by: engineer
## Model log
- pm grooming: sonnet (default) → DONE
- architect architecture: Claude Opus 5.5 → DONE (no new ADR; Redis-error behaviour settled by ADR 0014 + 0025)
- security plan: Claude Opus 5.5 (rule: security always opus) → PASS (0 critical, 0 high, 0 medium, 6 low D1-D6; controls DB1-DB10 in security.md)
- engineer implement: opus (rule: security-sensitive, Implementer model: opus) → in progress
## Gate 2 (2026-11-30)
- Plan approved by the user.
- tokens.check: the user confirmed it stays per instance and is documented (no `lt:<ns>` store).
- Redis-error behaviour: fail closed per ADR 0014 / ADR 0025 (no new ADR).
## Open questions
- none
## Deviations from plan
- Issue cites "ADR 0024" for fail-closed; the correct references are ADR 0014 and ADR 0025.
