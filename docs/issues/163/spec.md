# Spec: #163 build(deps): bump ws to 8.23.0 or later (GHSA-37g9-w4hg-h9qr)

Issue: https://github.com/MosheRW/sync-system/issues/163
Path: fast. Change type: build (deps). Model: docs/issues/142/spec.md (PR #155).

## Problem
`ws@8.22.1`, a runtime dependency of the WebSocket server in `apps/sync-server`, is affected by GHSA-37g9-w4hg-h9qr (memory-exhaustion DoS via automatic pong replies). The reviews of PR #160 (not reachable: `autoPong: false`, ping replies rate-limited after a send-buffer check) and PR #162 (probably reachable by any connected client) disagree. Upgrading fixes it either way.

## Acceptance criteria
- [ ] AC1: `pnpm-lock.yaml` resolves `ws` >= 8.23.0 everywhere (`pnpm why -r ws` shows no older version).
- [ ] AC2: `pnpm audit --audit-level=high` no longer lists GHSA-37g9-w4hg-h9qr.
- [ ] AC3: lint, typecheck, test and build pass repo-wide; `pnpm install --frozen-lockfile` succeeds.
- [ ] AC4: The PR description records which review's reachability reading holds.

## Out of scope
- Changing the ping/pong rate-limiting logic.

## Open questions
- None. (Note for the architect: #164 (a) minimatch may be folded into this lockfile refresh.)
