# State: #91 ci: ESLint needs >1.5 GB heap, release step 2 fails on a 2 GB Docker engine
- Path: fast
- Phase: grooming
- Branch: fix/91-eslint-heap
- PR: none
- Plan approved by user: no
- Security-sensitive: no (tbd by architect)
- Review rounds: 0
- Last updated by: pm
## Model log
- pm groom: sonnet (default) → DONE
## Open questions
- Choice between reduce lint memory / NODE_OPTIONS in release+CI container / document minimum Docker memory: user decides at Gate 2, architect proposes.
## Deviations from plan
- none
