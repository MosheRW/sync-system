# Architecture: #142 build(deps): bump cross-spawn to >=7.1.0 (GHSA-ghv9-86vm-4v8m)

Path: fast. Spec: [spec.md](spec.md).

## Repo layout

`monorepo` (pnpm workspaces `apps/*`, `packages/*`; no submodules). The change
is in the root only: `pnpm-lock.yaml`. No workspace package manifest changes.
Checks: root `pnpm install --frozen-lockfile`, `pnpm audit`, `pnpm lint`,
`pnpm typecheck`, `pnpm test`, `pnpm build`.

## Decisions

Decisions: none open. No ADR needed (the next free number stays 0029).

## Findings (verified in a scratch copy, nothing committed)

- pnpm is pinned to `pnpm@10.28.0+sha512...` (`packageManager`); local pnpm is
  10.28.0, and the release scripts (#69) refuse any other version.
- `cross-spawn` has one consumer, `eslint@9.39.5` (`^7.0.6`). Published:
  `7.1.0`, `7.1.1`, `7.1.2` (`7x` tag), `8.0.0` (`latest`). 7.1.2 has the same
  dependencies as 7.0.6 (`path-key`, `shebang-command`, `which`) and the same
  maintainer.
- **Refresh only.** `pnpm update -r cross-spawn --lockfile-only` on a copy of
  the root and workspace manifests plus the lockfile changes 4 lines of
  `pnpm-lock.yaml` and nothing else: `cross-spawn@7.0.6` → `7.1.2` (package
  entry with integrity, snapshot, and the `eslint` snapshot reference). No
  `package.json` changes, no other package moves. `pnpm audit --audit-level low`
  goes from `1 critical` (GHSA-ghv9-86vm-4v8m, `.>eslint>cross-spawn`) to
  `No known vulnerabilities found`, exit 0.
- **Refresh + override.** Adding `"cross-spawn": ">=7.1.0 <8"` and running
  `pnpm install --lockfile-only` gives the same resolution (7.1.2) plus a new
  `overrides:` line in the lockfile and the `package.json` change.
- Guards that might care: the #53/#63 pnpmfile guard (`scripts/release/lib.ts`)
  only checks for `.pnpmfile.cjs` and pnpmfile env settings; unaffected.
  `release-files.test.ts` checks the `packageManager` pin only; unaffected.
  `scripts/release/smoke.ts` builds its own `pnpm.overrides` in a temp project
  and doesn't read the root one; unaffected. Nothing tests the lockfile or the
  root overrides.
- CI (`.github/workflows/ci.yml`) and both Dockerfiles run
  `pnpm install --frozen-lockfile`; CI also runs `pnpm audit --audit-level=high`,
  which fails on `main` today and passes after this change.

## Approach

Recommended: **lockfile refresh only**:

```
pnpm update -r cross-spawn --lockfile-only
pnpm install --frozen-lockfile
```

Answer to the pm's open question (refresh only vs refresh + override):

| | Refresh only (recommended) | Refresh + override `>=7.1.0 <8` |
|---|---|---|
| Diff | 4 lines of `pnpm-lock.yaml` | lockfile + root `package.json` + lockfile `overrides:` |
| Stops a later regression | No, but the CI audit gate (`--audit-level=high`) and RELEASING step 2 catch a critical one | Yes, for every path |
| Upkeep | none | a permanent pin to review and drop later; it also forces 7.x on any future consumer that asks for 6.x or 8.x, which could break it quietly |

The `minimatch` override exists because no declared range reached a fixed
version (commit 56c71a6). Here `eslint`'s own range `^7.0.6` already allows
7.1.x, so an override adds upkeep without changing the result. Rejected:
upgrading eslint (out of scope, AC5) and the override (above). If the user
prefers the override at Gate 2, chunk 1 becomes the refresh + override variant
with the same message plus "and pin it with an override".

## Files to modify

- `pnpm-lock.yaml`: `cross-spawn` 7.0.6 → 7.1.2 (3 places, the only change).
- `docs/issues/142/STATE.md`: phase updates.

## Contracts / data model

None. Docker impact: none (Dockerfiles copy the lockfile; same frozen install).

Docs impact: none. `RELEASING.md` step 2 stays as written; its
`pnpm audit --audit-level=high` line simply passes again.

## Risks / edge cases

- cross-spawn 7.1.x changes how Windows batch-file arguments are escaped. It
  is used only by eslint's CLI (dev-only, not in any packed tarball or image
  runtime). `pnpm lint` running on Windows and in CI (Linux) covers it.
- An unrelated advisory published between plan and implementation could make
  the audit fail; per AC2, record it in a follow-up issue instead of fixing it
  here.
- Line endings: pnpm writes LF; commit the lockfile as written by pnpm.

## Security

Security-sensitive: yes
- Dependency change (dev-only `cross-spawn`, transitive through `eslint`), in
  `pnpm-lock.yaml`. Fixes critical GHSA-ghv9-86vm-4v8m. No runtime dependency,
  endpoint, schema or secret is touched.

## Implementer model

Implementer model: opus
Reason: a dependency change makes the plan security-sensitive, and Sonnet is
not available until 2026-12-02 17:00; the work itself is mechanical.

## Test plan

| Check | AC |
|---|---|
| `git diff main -- pnpm-lock.yaml` shows only the cross-spawn lines; no `package.json` diff | AC4, AC5 |
| `pnpm why -r cross-spawn` lists only 7.1.2 | AC1 |
| `pnpm install --frozen-lockfile` succeeds | AC3 |
| `pnpm audit --audit-level low` exits 0; `pnpm audit --audit-level high` exits 0 | AC2 |
| `pnpm lint`, `pnpm typecheck` pass | AC6 |
| `pnpm test` without `SYNC_TEST_REDIS_URL` (Redis suites skip) passes; CI runs the Redis suites | AC6 |
| `pnpm build` passes | AC6 |

## Implementation chunks

1. `build(deps): bump cross-spawn to 7.1.2 for GHSA-ghv9-86vm-4v8m`
   (`pnpm-lock.yaml` only)

No docs chunk (`Docs impact: none`).
