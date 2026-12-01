# State: #108 fix(release): check that sync-release runs the pinned buildkit before the ghcr push
- Path: fast
- Phase: merged (PR #133 merged 2026-12-01 as fb100a8)
- Branch: fix/108-pinned-buildkit-check
- PR: #133
- Plan approved by user: yes
- Security-sensitive: yes
- Review rounds: 1
- Last updated by: pm
## Model log
- pm groom: opus (rule: sonnet out of quota until Dec 2) → DONE
- architect plan: opus (rule: security-sensitive; NEXT_MODEL) → DONE
- security plan: opus (rule: always opus) → PASS
- engineer implement: opus (rule: security-sensitive; Implementer model) → DONE (resumed once after an API rate-limit cut-off; no work lost)
- qa review r1: opus (rule: sonnet out of quota) → PASS (QA verdict: PASS; checks 4/4 local, CI n/a per ADR 0018; criteria 3/3 met; 9/9 test mutations caught)
## Gate 2 decisions (user)
- Plan approved as written in architecture.md, plus all required security controls C1-C7 from security.md.
- L-2 (re-check before the build): not requested. L-3: advisory only.
- #122 stays separate (not folded in); #100 stays separate. docs/roadmap.md is not edited.
## Open questions
- none
## Deviations from plan
- Small: the C3 node assertion (`NODES=` read plus one `[ ... ] && grep ... || exit 1` line) sits between `BK=` and the bootstrap line, so a multi-node or non-docker-container builder is refused before anything is bootstrapped. It reads `docker buildx inspect sync-release` with the same per-command `DOCKER_CONFIG="$HOST_CFG"` prefix (C4). The parsing was checked against real `docker buildx inspect` output (buildx v0.31.1, Docker 29.2.0).
- Small: the check comment line in both blocks reads "one docker-container node, sync-release0, whose container runs the pinned BuildKit (...)" instead of the plan's wording.
