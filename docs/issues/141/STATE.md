# State: #141 test(server): apply the workflow policy to every workflow file, not just ci.yml
- Path: fast
- Phase: grooming
- Branch: test/141-workflow-policy-all-files
- PR: none
- Plan approved by user: no
- Security-sensitive: TBD (architect)
- Review rounds: 0
- Last updated by: pm
## Model log
- pm grooming: opus (rule: Sonnet quota exhausted until 2026-12-02 17:00) → DONE
## Open questions
- Enumerate all workflow files vs. allow only ci.yml: architect decides (enumerate-all recommended).
## Deviations from plan
- none
