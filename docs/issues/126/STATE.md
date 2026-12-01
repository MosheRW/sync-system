# State: #126 test(server): close the last gaps in the operator-guide secret check
- Path: fast
- Phase: merged (PR #136 merged 2026-12-01 as 0743d25)
- Branch: test/126-operator-guide-secret-gaps
- PR: #136
- Plan approved by user: yes
- Security-sensitive: yes (secret detection)
- Review rounds: 1
- Last updated by: pm
## Model log
- pm grooming: opus (rule: Sonnet quota exhausted until 2026-12-02 17:00, Opus used in its place) → DONE
- architect plan: opus (rule: Sonnet quota exhausted until 2026-12-02 17:00) → DONE
- security plan: opus (rule: security always opus) → PASS (medium 1, low 3; RC1-RC5 required)
- engineer implement: opus (architect Implementer model) → DONE
- qa review r1: opus (rule: Sonnet quota exhausted) → PASS
- security code r1: opus (rule: security always opus) → PASS (low 1: A1 leading-whitespace class in secretInImage)
- orchestrator: Gate 3 pending (QA PASS, security PASS)
## Open questions
- none
## Deviations from plan
- N2 follows security RC1: a backtick is a lead-in only, not a shell value
  terminator. The planned ok sample `` `TOKEN_SECRET=${TOKEN_SECRET}` `` is a bad
  sample now. `x&TOKEN_SECRET=${TOKEN_SECRET}` stays ok.
- Security S3 fixed instead of accepted: `)` added to the `SECRET_ASSIGNMENT`
  lead group, with its own samples, in an extra commit
  (`test(server): treat a case arm's ) as an assignment lead-in (#126 S3)`).
- N3a (RC3), stricter than written: `secretInImage` drops a comment line
  anywhere, not only while continued, as Docker does. A standalone `# note \`
  therefore no longer joins the next instruction into the comment, which was a
  pre-existing miss (`# note \` + `ENV TOKEN_SECRET=x`, now a bad sample).
  Blank lines are still dropped only while continued, and a dropped line never
  sets or clears the continued state.
- S4 (glued `\` before an indented line) is accepted as a false positive and
  noted in the `SAFE_SECRET_VALUE` JSDoc.
- Environment: this worktree's node_modules was missing `yaml` (a devDependency
  already in the lockfile). Fixed locally with `pnpm install --frozen-lockfile
  --offline`; no lockfile or package change.
