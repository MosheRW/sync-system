# State: #99 fix(server): share the per-app wrong-door budget and tokens.check limit across instances
- Path: fast
- Phase: grooming
- Branch: fix/99-shared-door-limits
- PR: none
- Plan approved by user: no
- Security-sensitive: yes
- Review rounds: 0
- Last updated by: pm
## Model log
- pm grooming: sonnet (default) → DONE
## Open questions
- tokens.check: global in Redis or documented per instance? (architect decides)
## Deviations from plan
- Issue cites "ADR 0024" for fail-closed; the correct references are ADR 0014 and ADR 0025.
