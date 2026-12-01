# Spec: #142 build(deps): bump cross-spawn to >=7.1.0 (GHSA-ghv9-86vm-4v8m)

Issue: https://github.com/MosheRW/sync-system/issues/142
Path: fast. Change type: build (deps).

## Problem

`pnpm audit` on `main` reports a **critical** advisory,
[GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m):
`cross-spawn` `>=7.0.0 <7.1.0` allows command injection on Windows when it
spawns batch files. The patched versions are `>=7.1.0`. The lockfile
resolves `cross-spawn@7.0.6`, dev-only, through `eslint@9.39.5` (directly and
as a peer of `eslint-config-prettier` and `typescript-eslint`).

It was raised as medium advisory M1 in the security review of PR #137 (#131)
and again by QA and security on PR #140 (#128): the `pnpm audit
--audit-level=high` line in `RELEASING.md` step 2 fails on the current
lockfile, so it blocks every step 2 run (release, dry-run, check, R2).
Contributors develop on Windows.

`eslint@9.39.5` declares `cross-spawn: ^7.0.6`, so a lockfile refresh may be
enough; otherwise a root `pnpm.overrides` entry `"cross-spawn": ">=7.1.0 <8"`
(next to the existing `minimatch` override). The choice is the architect's.

## Acceptance criteria

- [ ] AC1: `pnpm-lock.yaml` resolves only `cross-spawn` versions `>=7.1.0 <8`;
      `pnpm why -r cross-spawn` shows no other version on any path.
- [ ] AC2: `pnpm audit --audit-level low` on the branch exits 0, or lists
      nothing beyond what `main` lists today apart from GHSA-ghv9-86vm-4v8m
      (which is gone). `pnpm audit --audit-level high` exits 0 unless a new,
      unrelated high/critical advisory appears (record it in a follow-up).
- [ ] AC3: `pnpm-lock.yaml` is committed and `pnpm install --frozen-lockfile`
      succeeds.
- [ ] AC4: No runtime (non-dev) dependency changes in any workspace package;
      the diff touches only `pnpm-lock.yaml` and, if an override is used, the
      root `package.json` `pnpm.overrides`.
- [ ] AC5: No eslint (or typescript-eslint) major-version bump.
- [ ] AC6: Lint, typecheck, tests and build still pass repo-wide.

## Out of scope

- Upgrading eslint or typescript-eslint to a new major version.
- Fixing other audit advisories that show up later (separate issues).
- Adding `pnpm audit` as a CI gate.

## Open questions

- None blocking. If a lockfile refresh alone pulls `7.1.x`, should an override
  still pin it? Left to the architect's plan and Gate 2.
