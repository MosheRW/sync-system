# State: #200 feat: interactive release scripts for the maintainer
- Path: full
- Phase: implementation
- Branch: feat/200-interactive-release-scripts
- PR: #201 (draft, base chore/devops-agent)
- Plan approved by user: yes
- Security-sensitive: yes
- Review rounds: 0
- Last updated by: engineer
## Model log
- pm grooming: sonnet (default) → DONE
- pm gate1-update: sonnet (default) → DONE
- architect plan: opus (default/NEXT_MODEL) → DONE
- security plan: opus (rule) → FAIL
- architect revise-1: opus (rule) → DONE (all 12 security controls adopted, none declined; see architecture.md "Security")
- security plan round 2: opus (rule) → PASS
## Open questions
- none
## Gate 2 decisions (user)
- ADR 0036: option 2, Accepted.
- ADR 0037: option 2, Accepted.
- Q1: the Docker-backed dry-run test (D1) runs only when RELEASE_DRY_RUN_DOCKER=1 is set and Docker is available; otherwise skipped.
- Security round-2 advisories M4, L7, L8, L9, L10, L11 are in scope, with the round-2 conditions on the accepted C4 deviations.
## Deviations from plan
- Stacked on chore/devops-agent (PR #199); the architect opens the draft PR with base chore/devops-agent and retargets to main after #199 merges.
