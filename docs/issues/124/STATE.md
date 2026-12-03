# State: #124 feat(reader): repeat counter for verses recited several times
- Path: full
- Phase: design
- Branch: feat/124-repeat-counter
- PR: none
- Plan approved by user: no
- Security-sensitive: yes
- Review rounds: 0
- Last updated by: designer
## Model log
- pm groom: sonnet (default) → DONE
- designer: sonnet (default; badge follows #123 patterns) → DONE
## Open questions
- None open. Gate 1: approved by the user 2026-12-03, all recommendations (Q1 to Q9 resolved; field is the optional verse attribute `repeat`, integer 2 to 1000, schema v2).
- Designer defaults for the user to veto at Gate 2 (design.md section 12): reset asks for confirmation only in a group; solo count starts at 0 each load.
## Deviations from plan
- Stacked on #123 (PR #130, branch feat/123-verse-display); merge bottom-up (#123, #124, #125). Branch cut from origin/feat/123-verse-display, not main.
- Merged origin/feat/123-verse-display into this branch (merge commit) on 2026-12-03 before design.
