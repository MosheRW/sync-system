# State: #210 chore(reader): release reader 1.1.0
- Path: fast
- Phase: validation
- Branch: chore/210-reader-release
- PR: #213
- Plan approved by user: yes (Gate 2, 2026-12-16)
- Security-sensitive: no
- Review rounds: 4
- Last updated by: qa
## Model log
- pm grooming: sonnet (default) → DONE
- architect plan: opus (NEXT_MODEL from pm) → DONE
- engineer implement: opus (rule: architect Implementer model) → DONE
- qa review: sonnet (NEXT_MODEL from engineer/security) → BLOCKED (INCOMPLETE: vite audit advisory fails the dry run; disk full prevented reader tests and smoke)
- engineer fix: opus (rule: fix round) → DONE
- qa review r2: opus (rule: round 2) → PASS
- engineer fix r2: opus (rule: fix round) → DONE
- qa review r3: opus (rule: round 3) → PASS
- engineer fix r3: sonnet (orchestrator: one-line docs fix) → DONE
- engineer fix r4: opus (rule: fix round) → DONE
- qa review r4: opus (rule: round 4) → PASS
## QA verdict
- Round 2 (f4a9861): PASS. `pnpm audit` clean; reader 2993 tests, scripts 192, release-files, lint, typecheck, build pass; `release.sh reader --dry-run` passed; mounted-resources smoke PASS, peak 166 MiB. The hand-edited lockfile stays byte-identical after `pnpm install --lockfile-only`. The `"use client"` MODULE_LEVEL_DIRECTIVE build warnings were already on origin/main. Advisories: the smoke's own build fails in Git Bash without `IMAGE=` (already on main); no server changeset for semver 7.8.6.
- Round 3 (14c5bd8, delta 700afab..HEAD): PASS. Mounted-resources smoke without `IMAGE=` in Git Bash builds and passes (cgroup peak 176 MiB, gate 200); the `cygpath` branch is skipped when `cygpath` is absent (Linux path unchanged); `pnpm changeset status` (server stays minor), root lint, scripts 192/192, release-files 89 (+2 skipped), reader 2993 (+4 skipped) pass; all 20 commits signed. Advisory: `.changeset/semver-ghsa.md` says semver parses only operator config, the server's own version and the Redis version, but `apps/sync-server/src/ws/handshake.ts:53-56` also parses the client-sent `hello.appVersion` (after API-key check, capped at 64 chars).
- Round 4 (68d92ea, delta 8accc9e..HEAD): PASS. The lockfile changes only the sync-server importer's semver specifier (`^7.8.6`, still 7.8.6, no drift); `pnpm install --frozen-lockfile` and `pnpm audit` are clean; server tests 2355 (+321 skipped), root typecheck/lint, scripts 192/192, release-files 89 (+2 skipped), build + `pack:check`, `pnpm changeset status` (server minor) pass. The changeset text matches `handshake.ts:48-56` and `MAX_APP_VERSION_LENGTH = 64`. All 4 commits signed. No findings.

## Gate 2 decisions (user, 2026-12-16)
- Version **1.1.0** (Option A, minor); chunk 5 records in `docs/versioning.md` that a new look is minor.
- R1 `BLOCKERS` **emptied** (`BLOCKERS=""`); Blocked paragraph and `release-files.test.ts` updated as planned.
- Rest of the plan approved, including the CHANGELOG note that the finished button needs the pending server changeset and is hidden on older servers.
## Gate 3 decisions (user, 2026-12-17)
- Raise `apps/sync-server` `semver` to `^7.8.6` so the server requires the GHSA-rfgr-cjwv-66j6 fix (51b665f). The lockfile changes only that importer specifier (still 7.8.6, no drift); `.changeset/semver-ghsa.md` now says the server requires 7.8.6 or later and supersedes the fix round 2 "range already allows" wording.
## Open questions
- The finished button (#185) needs a server release that is not out yet (pending changeset); release order is the user's call.
- QA round 1 (incomplete): `release.sh reader --dry-run` fails at pnpm audit (critical vite GHSA-p4f5-76q4-ffq7, lockfile vite 8.3.5, needs >= 8.3.7); the C: volume was full, so reader tests, scripts tests and the smoke were not completed. Needs a vite bump PR and free disk, then QA re-run.
- Fix round 1 (user decision 2026-12-17, fix in this PR): vite `^8.3.7`, locked at 8.3.7 (97fa028; rolldown 1.2.16 → 1.2.19 as vite 8.3.7 requires `~1.2.18`), and the moderate semver GHSA-rfgr-cjwv-66j6 locked at 7.8.6 for `apps/sync-server` and `@changesets/cli` (290ea96, lockfile only, in range). `pnpm audit` reports no known vulnerabilities. QA re-runs the image dry run.
## Deviations from plan
- Docker dry run not run by the engineer: the Docker Desktop Linux engine on this machine answered every API call with `500 Internal Server Error` (`dockerDesktopLinuxEngine`, no WSL VM running) for more than 10 minutes, so neither the "Reader dry run (QA)" R3 block (`RV=1.1.0`) nor `apps/reader/tools/smoke/mounted-resources.sh` could start; the 401 fallbacks never applied. The engine was not restarted (user's machine). QA (or the maintainer's optional pre-R1 dry run) must run both once the engine is back; after the #201 merge the dry run is `bash scripts/release/release.sh reader --dry-run` (it reads `RV=1.1.0` from `apps/reader/package.json`). The only other context, `my-remote`, is the production host and was not used.
- CHANGELOG: the authoring-aid sentences of #186 moved into their own "Bold and italic in the authoring aid" bullet, the section/verse shared `counts` cap into the repeat-counter bullet, the group behaviour of notes into "Notes in a group", and the three samples into one bullet (grouping per plan section 4.7); no fact dropped except "`[^id]` is reserved for notes", which #184 superseded.
- CHANGELOG `## 1.1.0` gained a Vite 8.3.7 hardening bullet (same style as the sync server's `ws` GHSA note). The semver fix is its own commit (`fix(deps)`) rather than part of the vite commit: it touches another package's lock entries.
- `docs/roadmap.md`: only the reader-image "Still open" bullet changed; the separate "Content schema v3 ... freezes at the next reader release" bullet was left as is.
- Merged `main` (2936efc, #201 interactive release scripts) into the branch as 50e8c07 at the orchestrator's request. #201 moved the reader R1 block out of `RELEASING.md` into `scripts/release/sh/reader.sh`, so the plan's `BLOCKERS=""` and `RV=1.1.0` edits to `RELEASING.md` no longer apply: `RELEASING.md` now uses `--version X.Y.Z` (no reader version to bump). The blocker list is now `READER_BLOCKERS=""` in `reader.sh`; its dry-run skip line prints `none` for an empty list; the Blocked paragraph names `READER_BLOCKERS`; `release-files.test.ts` pins `READER_BLOCKERS="[0-9 ]*"` and the new prose, and the reader at 1.1.0. Every R1 check is unchanged. `scripts/release/*.test.ts` (192) and the release-files test pass; their `1.0.0` reader values are fixtures in throwaway repos, not the real version.
- Fix round 2 (triage S1/Q2): `.changeset/semver-ghsa.md` (669a38c) says the server is built and tested with semver 7.8.6 and that the declared range `^7.7.0` already allows it, rather than "requires 7.8.6+": the fix was lockfile only (290ea96), so npm consumers are not forced to 7.8.6 and the changeset tells them to update a lockfile that pins an older 7.x. The server is already at `minor` from `finished-button.md`, so the patch does not change the bump.
- Fix round 2 (triage Q1, f9abcd9): the smoke builds with `cygpath -m` paths only when `cygpath` exists; the run-time bind mount keeps its existing `cygpath -w` helper. Verified in Git Bash without `IMAGE=`: build and smoke PASS, cgroup peak 185 MiB (gate 200).
