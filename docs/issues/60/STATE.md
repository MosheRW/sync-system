# State: #60 docs: harden the Swarm deployment guidance (follow-up to #51)
- Path: fast
- Phase: architecture
- Branch: docs/60-swarm-hardening
- PR: #111
- Plan approved by user: no
- Security-sensitive: yes (Swarm secret mode/owner, plaintext overlay traffic, allow-list and per-IP limits)
- Review rounds: 0
- Last updated by: security
## Model log
- pm grooming: sonnet (default) → DONE
- architect plan: opus (default) → DONE (dind 2-node Swarm spike on Docker 29.2.0 confirmed both claims; cleaned up)
- security plan: opus (rule) → PASS (0 critical, 0 high, 3 medium, 7 low; required controls in security.md)
## Open questions
- none
## Deviations from plan
- none
