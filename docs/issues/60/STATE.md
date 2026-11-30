# State: #60 docs: harden the Swarm deployment guidance (follow-up to #51)
- Path: fast
- Phase: validation
- Branch: docs/60-swarm-hardening
- PR: #111
- Plan approved by user: yes (Gate 2, 2026-11-29)
- Security-sensitive: yes (Swarm secret mode/owner, plaintext overlay traffic, allow-list and per-IP limits)
- Review rounds: 2
- Last updated by: qa
## Model log
- pm grooming: sonnet (default) → DONE
- architect plan: opus (default) → DONE (dind 2-node Swarm spike on Docker 29.2.0 confirmed both claims; cleaned up)
- security plan: opus (rule) → PASS (0 critical, 0 high, 3 medium, 7 low; required controls in security.md)
- engineer implement: opus (rule/Implementer model) → DONE (verification re-run on Docker 29.2.0, see swarm-verification.md; 5 chunks; lint and test results in the PR comment)
- qa validate: sonnet (NEXT_MODEL) → PASS (lint, 149/149 tests; 6/6 criteria met; 1 low advisory: same-node "no packet" wording)
- security code: opus (rule) → PASS (same low advisory: same-node "no packet" wording)
- engineer fix: opus (rule) → DONE (user asked to fix the low advisory: guide and swarm-verification.md now say no ESP or VXLAN packet and state the capture filter; pnpm lint and repo-hygiene test pass)
- qa validate round 2: opus (rule) → PASS (fix verified: guide L1072 and swarm-verification.md say no ESP or VXLAN packet, matching the `esp or udp port 4789` capture; pnpm lint pass, pnpm test pass incl. 149/149 release scripts; 6/6 criteria met; no findings)
## Open questions
- none
## Deviations from plan
- Verification: the plan's `/health` test config (`return 200` inside the allow-listed location) cannot show a 403, because nginx runs `return` before `allow`/`deny`. Switched the stand-in to `proxy_pass` and redeployed; recorded in swarm-verification.md.
- Verification: stand-in image `nginxinc/nginx-unprivileged:1.30.6-alpine` (target 8080) instead of `nginx`, to match the guide's proxy snippet (security L4).
- Added an M2 test (stack `m`: redeploy with `encrypted` added keeps the old unencrypted network; `docker stack rm` + deploy fixes it), so the guide states it as checked.
- Guide snippet for the proxy uses `target: 8443`, `published: 443` and the unprivileged image (security L4); the "Under Swarm" paragraph says `listen 8443 ssl;`.
- Did not claim the YAML `mode: 400` (no leading zero) result in the guide (not tested); the snippet comment only says to keep the leading 0.
- STATE.md is committed as its own `docs(state)` commit after the full checks, not inside chunk 5.
- Merged origin/main (79 commits, guide auto-merged cleanly) before the full check run; no rebase.
