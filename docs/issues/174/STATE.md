# State: #174 feat: production compose with nginx and Let's Encrypt for server and reader
- Path: full
- Phase: grooming (Gate 1 confirmed)
- Branch: feat/174-production-compose
- PR: none
- Plan approved by user: no
- Security-sensitive: yes (internet exposure, TLS, secrets)
- Review rounds: 0
- Last updated by: pm
## Model log
- pm grooming: sonnet (default) → DONE
- pm spec update: sonnet (default) → DONE
## Open questions
- Resolved at Gate 1: IPv4 only; conservative env-overridable rate limits; /health and /ready private
- For architect to verify: READER_SYNC_URL runtime vs build time; existing GHCR tags to pin
## Deviations from plan
- none
