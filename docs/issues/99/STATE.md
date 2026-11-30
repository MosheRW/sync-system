# State: #99 fix(server): share the per-app wrong-door budget and tokens.check limit across instances
- Path: fast
- Phase: architecture
- Branch: fix/99-shared-door-limits
- PR: #120
- Plan approved by user: no
- Security-sensitive: yes
- Review rounds: 0
- Last updated by: security
## Model log
- pm grooming: sonnet (default) → DONE
- architect architecture: Claude Opus 5.5 → DONE (no new ADR; Redis-error behaviour settled by ADR 0014 + 0025)
- security plan: Claude Opus 5.5 (rule: security always opus) → PASS (0 critical, 0 high, 0 medium, 6 low D1-D6; controls DB1-DB10 in security.md)
## Open questions
- tokens.check: decided by architect: stays per instance, documented (load bound, not a guessing bound; global would make the lockout lever N times cheaper and add a Redis call to junk checks). Shown at Gate 2; user may override (alternative in architecture.md).
## Deviations from plan
- Issue cites "ADR 0024" for fail-closed; the correct references are ADR 0014 and ADR 0025.
