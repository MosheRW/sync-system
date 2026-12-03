# State: #163 build(deps): bump ws to 8.23.0 or later (GHSA-37g9-w4hg-h9qr)
- Path: fast
- Phase: validation
- Branch: build/163-ws
- PR: #166
- Plan approved by user: yes (Gate 2, 2026-12-03)
- Security-sensitive: yes
- Review rounds: 1
- Last updated by: qa
## Model log
- pm groom: sonnet (default) → DONE
- architect plan: opus (default) → DONE
- security plan: opus (rule: security always opus) → PASS
- engineer implement: opus (rule: security-sensitive dependency) → BLOCKED (harness worktree write guard after chunk 2)
- engineer continue: opus (rule: continuations opus) → DONE
- qa validation round 1: sonnet (NEXT_MODEL) → PASS
## Gate 2 decisions (2026-12-03)
1. As planned: `ws` raised to `^8.23.0` in apps/sync-server,
   packages/client and packages/react; lockfile refresh (resolves 8.23.1).
2. Security L1 taken: root `pnpm.overrides.minimatch` floor is `^11.0.8`
   (not `^11.0.7`); the lockfile still resolves 11.0.10. Commit refs #163
   and #164.
3. Security L2 taken: one docs chunk, `packages/client/README.md`
   "Node usage" tells Node users to use `ws` 8.23.0 or later
   (GHSA-37g9-w4hg-h9qr), with a client patch in the changeset.
4. The server patch changeset does not claim the server was exploitable
   (`autoPong` is false).
5. Release version for #129: 1.1.0 (no action here).
6. Stack: #166 -> #165 (#164) -> #167 (#129); merge bottom-up.
## Open questions
- none
## Deviations from plan
- Extra docs chunk `docs(client): tell node users to use ws 8.23.0 or
  later` and a client patch in the changeset (Gate 2 decision 3,
  security L2); the plan had `Docs impact: none`.
- minimatch override floor `^11.0.8` instead of `^11.0.7` (Gate 2
  decision 2, security L1).
- Commits carry only the `Refs:` trailer (session instruction: no
  co-author trailers).
