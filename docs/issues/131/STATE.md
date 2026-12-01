# State: #131 test(server): drop scripting and keyspace-scan commands from the userWithoutGet ACL user
- Path: fast
- Phase: architecture
- Branch: test/131-acl-drop-scripting-scan
- PR: #137
- Plan approved by user: no
- Security-sensitive: no (architect; pm had yes, test fixture only, see architecture.md)
- Review rounds: 0
- Last updated by: security
## Model log
- pm grooming: opus (rule: sonnet quota exhausted) → DONE
- architect plan: opus (NEXT_MODEL + sonnet quota) → DONE
- security plan: opus (rule) → PASS
## Open questions
- none
## Deviations from plan
- Orchestrator overrode Security-sensitive (architect: no) and ran the security plan review, since the change edits an ACL rule. Result: PASS, see security.md.
