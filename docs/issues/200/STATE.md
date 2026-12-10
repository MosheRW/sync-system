# State: #200 feat: interactive release scripts for the maintainer
- Path: full
- Phase: architecture
- Branch: feat/200-interactive-release-scripts
- PR: #201 (draft, base chore/devops-agent)
- Plan approved by user: no
- Security-sensitive: yes
- Review rounds: 0
- Last updated by: security
## Model log
- pm grooming: sonnet (default) → DONE
- pm gate1-update: sonnet (default) → DONE
- architect plan: opus (default/NEXT_MODEL) → DONE
- security plan: opus (rule) → FAIL
- architect revise-1: opus (rule) → DONE (all 12 security controls adopted, none declined; see architecture.md "Security")
- security plan round 2: opus (rule) → PASS
## Open questions
- Q1: gate the Docker-backed dry-run test behind RELEASE_DRY_RUN_DOCKER=1 as well as Docker availability? (architecture.md)
- Q2: ADR 0036 (dry run without a terminal), recommended option 2
- Q3: ADR 0037 (image-bump-build subcommand, pins in sh/pins.sh), recommended option 2
## Deviations from plan
- Stacked on chore/devops-agent (PR #199); the architect opens the draft PR with base chore/devops-agent and retargets to main after #199 merges.
