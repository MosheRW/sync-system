# Triage: #210 release reader 1.1.0

## Round 2

Reviews: QA round 2 (PASS), security round 2 (PASS). No Copilot comments. Fix diff: 97fa028, 290ea96.

Counts: 3 findings (S1 and Q2 are one root cause); 2 REAL, 1 NOISE, 0 UNSURE. FIX-NOW 2, FOLLOW-UP-NOW 0, FOLLOW-UP-LATER 0, ACCEPT 0, DISMISS 1, ASK-USER 0.

| ID | Source | Severity (reported -> rated) | Verdict | Disposition | Evidence | Reason |
|---|---|---|---|---|---|---|
| S1 / Q2 | security low, QA advisory 2 (same issue) | low -> low | REAL | FIX-NOW | 290ea96 moves `apps/sync-server` runtime `semver` to 7.8.6; `apps/sync-server/CHANGELOG.md:31` shows the pattern (ws GHSA note, 6ae7f33); `.changeset/` has only `finished-button.md` (minor, fixed group) | Caused by this PR's fix diff. One small patch changeset for `@mosherw/sync-system-server`, ~5 lines, no design decision. |
| Q1 | QA advisory 1 | low -> low | REAL | FIX-NOW | `apps/reader/tools/smoke/mounted-resources.sh:35-38`: `dk build -f "$reader/Dockerfile" -t "$IMAGE" "$root"` with `MSYS_NO_PATHCONV=1` passes `/c/...` paths; header (line 10) claims Git Bash works; `scripts/release/sh/common.sh:96` already has the `cygpath -m` idiom | Pre-existing on main, but a 2-line fix in a release tool of this release PR, and the user wants small low items fixed in place. Convert both `$root` and the Dockerfile path with `cygpath -m` when available (as `hostpath()` at line 51 does with `-w`). Verify by running the script without `IMAGE=` in Git Bash. |
| Q3 | QA note (root `pnpm test` failed twice) | none -> none | NOISE | DISMISS | QA report: failures were vitest `Failed to start forks worker` / 15 s timeouts, no assertion failed, ran concurrently with the Docker dry run; each package passes alone (2355 / 594 / 234 / 220 / 2993) and the Linux-container dry-run `pnpm test` passed | Host load, not a code fault. Not a failing check: the checks pass on rerun. Not caused by this diff (no test or config changed). |

### Follow-up groups
None.

### ASK-USER
None.

### FIX-NOW instructions for the engineer
1. Add `.changeset/semver-ghsa.md`: `'@mosherw/sync-system-server': patch`, one paragraph in the style of the `ws` note: the server now depends on `semver` 7.8.6 or later (GHSA-rfgr-cjwv-66j6, moderate ReDoS); semver only parses operator config and the Redis version, so this is a hardening update.
2. In `mounted-resources.sh`, build with Windows-form paths under Git Bash (`cygpath -m` for `$root` and the `-f` Dockerfile path when `cygpath` exists). Run `pnpm lint` and the release tests afterwards.
