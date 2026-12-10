---
name: release
description: 'Release and container-file guidance for this repo: what RELEASING.md and the release ADRs require of Dockerfiles, compose files, deploy files and release scripts (digest pinning, the host / build container / publish container credential split, maintainer-only Phase B, bash-only blocks, dry runs, the tests that guard these files). Use when planning, implementing, reviewing or operating anything that touches Dockerfiles, compose*.yaml, deploy/, scripts/release/, RELEASING.md, image tags, versions or a release.'
---

# Release

`RELEASING.md`, `docs/versioning.md`, `docs/production.md` and the accepted
ADRs (0016, 0017, 0019, 0020, 0023, 0024, 0029, 0033) are the source of truth.
This skill tells you where to look and what never to break. When they
disagree with this file, they win; flag the drift as a finding.

## Who owns what
| Work | Who |
|---|---|
| Changes to Dockerfiles, `compose*.yaml`, `deploy/`, `scripts/release/`, `RELEASING.md` | The normal pipeline: pm → architect → engineer → qa ∥ security → triage. These files are product code. |
| Phase A (release PR: changesets, version bump, changelog, dry run) | Agents may prepare it through the pipeline. |
| Phase B (tag, build container, npm publish, image push, GitHub release) and the reader's R1–R5 | **The maintainer only.** No agent tags, publishes, pushes an image, logs in to a registry or creates a release. |
| Running containers from published images, standalone compose files and ad-hoc deploy scripts outside the repo | `devops`, on the user's request only. |

Interactive release scripts are fine as product code (through the pipeline),
but they guide the maintainer through Phase B; an agent never runs their
credential steps.

## The credential rule (RELEASING.md "The rule")
Code that runs project dependencies never sees a credential; the place that
holds a credential runs no project code.
- Host: `git tag`, `git bundle`, `docker`, image build and push; holds the
  git login and registry tokens.
- Build container: install, audit, lint, typecheck, test, build, smoke,
  `pack:check`; no credential, ever.
- Publish container: `npm publish` of checked tarballs; no clone, no install,
  no project code; the npm token only.
A change that moves a credential into a place that runs project code, or
project code into the publish container, is a critical finding.

## Files and their guards
- Images are pinned by **tag and digest** (`name:tag@sha256:…`) in every
  compose file, Dockerfile `FROM` and release block. A new unpinned image is
  a finding. Node image bumps follow ADR 0029 (own PR, provenance checks,
  baseline build before the bump).
- The BuildKit reference must be identical in every `docker buildx create`
  and `BK=` line (`apps/sync-server/test/release-files.test.ts`).
- `compose.production.yaml` is guarded by
  `apps/sync-server/test/production-compose.test.ts` and
  `apps/reader/test/production-compose.node.test.ts`; `compose.yaml` by
  `apps/reader/test/compose.node.test.ts`. Change the file and its test in
  the same chunk.
- Production hardening stays: read-only root, `cap_drop: [ALL]`,
  `no-new-privileges`, non-root users, log limits, health checks, secrets
  from files (ADR 0024), env file outside the clone with mode 600.
- The dev compose files (`compose.yaml`, `compose.redis.yaml`,
  `compose.multi.yaml`) are never exposed to the internet.
- Real env files and release output are git-ignored
  (`deploy/production/*.env`, `.release-out/`); never commit them.

## Scripts and blocks
- bash only, never PowerShell or cmd; `set -euo pipefail`; never `-x`.
- `export MSYS_NO_PATHCONV=1` and `cygpath -m` for host paths, so they run in
  Git Bash on Windows.
- Credential steps are one `( … )` subshell with `trap … EXIT` cleanup; tokens
  are read only at a `read -rs` prompt, never from arguments, files or
  history.
- Working folders live outside the repo (`$HOME/sync-release-$V` or
  `mktemp -d`); refuse symlinks and wrong folders before deleting anything.
- Every destructive or publishing step asks first and has a dry-run path.
- Release script changes keep their tests in `scripts/release/*.test.ts`
  passing; new scripts get tests in the same style.

## Versions
- Packages: one fixed changesets group (protocol, client, react, server),
  tag `vX.Y.Z` (ADR 0016).
- Reader: its own version and tag `reader-vX.Y.Z`, image only, bumped by
  hand in `apps/reader/package.json`, `apps/reader/src/config/version.ts`
  and `apps/reader/CHANGELOG.md` (ADR 0023).
- Images: `ghcr.io/mosherw/sync-system-server` and
  `ghcr.io/mosherw/sync-system-reader` (canonical), Docker Hub mirrors.

## Review checklist (qa, security)
- [ ] Every image pinned by tag and digest; no `latest` in compose files.
- [ ] No credential reaches the build container or project code; no token
      in a file, argument, log or `-x` trace.
- [ ] Production hardening kept; dev compose not exposed.
- [ ] The guarding tests changed with the files and pass.
- [ ] `RELEASING.md` / `docs/production.md` updated when a step changed.
- [ ] Nothing in the change lets an agent tag, publish or push.
