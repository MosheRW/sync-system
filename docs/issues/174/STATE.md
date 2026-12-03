# State: #174 feat: production compose with nginx and Let's Encrypt for server and reader
- Path: full
- Phase: architecture
- Branch: feat/174-production-compose
- PR: #175
- Plan approved by user: yes
- Security-sensitive: yes (internet exposure, TLS, secrets)
- Review rounds: 0
- Last updated by: security
## Model log
- pm grooming: sonnet (default) → DONE
- pm spec update: sonnet (default) → DONE
- architect plan: opus (default; security-sensitive) → DONE
- architect revise (Gate 2 decisions): opus (rule: revision of a security-sensitive plan) → DONE
## Open questions
- Resolved at Gate 1: IPv4 only; conservative env-overridable rate limits; /health and /ready private
- Verified by architect: READER_SYNC_URL and key are runtime env (no rebuild); pins server 1.1.0 and reader 1.0.0 by digest (see architecture.md)
- Gate 2 (decided by the user, binding):
  1. ADR 0033: option 4, manual standalone bootstrap (not the recommended
     option 1). Kept from option 1: no Docker socket, the deploy hook copies
     only the cert and key to `nginx-certs` (0440 root:101), the in-nginx
     watcher reload, and the ACME account key only in the certbot volume.
     The HTTP-only nginx bootstrap is removed. The ADR stays Proposed; the
     engineer accepts it in chunk 1.
  2. Security advisory M6 (internal-only network): declined; the single
     default network stays.
  3. Plan otherwise approved; RC1-RC9 remain required (RC5 amended for the
     profile-gated `certbot-bootstrap` port, see architecture.md)
- Security plan review round 1: PASS (0 critical, 0 high, 6 medium, 10 low); required controls RC1-RC9 in security.md are part of the plan
- Security plan re-review after Gate 2 revision: PASS (0 critical, 0 high, 0 medium, 4 new low N1-N4); RC1, RC2, RC5, RC7 amended in security.md ("Re-review after Gate 2 revision"); M6 recorded as declined by the user
## Deviations from plan
- Plan revised after Gate 2 (option 4). The architect chose a "hold"
  (nginx not started, container `unhealthy`) over exit-on-missing-cert:
  an exiting container under `restart: unless-stopped` can make `up -d`
  hang with no message. The orchestrator may confirm with the user.
