# State: #174 feat: production compose with nginx and Let's Encrypt for server and reader
- Path: full
- Phase: architecture
- Branch: feat/174-production-compose
- PR: #175
- Plan approved by user: no
- Security-sensitive: yes (internet exposure, TLS, secrets)
- Review rounds: 0
- Last updated by: security
## Model log
- pm grooming: sonnet (default) → DONE
- pm spec update: sonnet (default) → DONE
- architect plan: opus (default; security-sensitive) → DONE
## Open questions
- Resolved at Gate 1: IPv4 only; conservative env-overridable rate limits; /health and /ready private
- Verified by architect: READER_SYNC_URL and key are runtime env (no rebuild); pins server 1.1.0 and reader 1.0.0 by digest (see architecture.md)
- Gate 2: ADR 0033 (TLS bootstrap and reload, recommended option 1) needs a user decision
- Security plan review round 1: PASS (0 critical, 0 high, 6 medium, 10 low); required controls RC1-RC9 in security.md are part of the plan
## Deviations from plan
- none
