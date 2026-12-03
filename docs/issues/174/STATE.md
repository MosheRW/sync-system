# State: #174 feat: production compose with nginx and Let's Encrypt for server and reader
- Path: full
- Phase: grooming
- Branch: feat/174-production-compose
- PR: none
- Plan approved by user: no
- Security-sensitive: yes (internet exposure, TLS, secrets)
- Review rounds: 0
- Last updated by: pm
## Model log
- pm grooming: sonnet (default) → DONE
## Open questions
- Per-IP rate-limit values at nginx
- Is /health or /ready public for uptime monitors
- Reader READER_SYNC_URL runtime vs build time; verify against published image
- Initial pinned image tags (confirm in GHCR)
- IPv6 listen by default
## Deviations from plan
- none
