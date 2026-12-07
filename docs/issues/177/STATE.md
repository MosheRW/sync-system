# State: #177 feat: reader loads books and fonts from a host-mounted folder
- Path: full
- Phase: validation
- Branch: feat/177-reader-host-resources
- PR: #179 (ready for review, base feat/176-reader-fonts)
- Plan approved by user: yes
- Security-sensitive: yes
- Review rounds: 2
- Last updated by: qa
## Model log
- pm grooming: sonnet (default) → DONE
- architect plan: opus (NEXT_MODEL) → DONE
- security plan: opus (rule) → PASS
- engineer implement: opus (rule: security-sensitive) → DONE (one run was cut by an API rate limit and resumed on the same model; nothing was redone)
- qa validate: opus (NEXT_MODEL) → PASS
- engineer fix: opus (rule: fix round) → DONE
- qa validate round 2: opus (rule: round 2) → PASS (one run was cut by an API rate limit and resumed on the same model)
## Gate 1 decisions (user)
1. Default merge mode: `add`.
2. Layout: one mount `/resources` with `books/` and `fonts/` subfolders.
3. `add`-mode ID collision: mounted overrides bundled, with a log line.
4. Host changes picked up on container restart only (no live reload).
5. Limits: 5 MiB per book, max 500 books; 2 MiB per font, max 20 fonts.
6. Fonts: woff2 only; display name from the file name.
7. Rejected files: server log plus a count on the health output.
8. Library index: built by the server at startup, served at runtime, merged with the build-time index.
## Gate 2 decisions (user, 2026-12-07)
- ADR 0035 accepted: A1, B1, C1, D1, E1, and F2 (refuse every symlink) instead of the recommended F1.
- Q2 role settings READER_FONT_UI / READER_FONT_READING, replace by family name; Q3 totals 64/16 MiB if the S4 smoke peak stays < ~200 MiB, else 32 MiB books; Q4 `Family_Name-700.woff2`; Q5 /health counts only when mounted; Q7 replace + missing folder = Startup error; Q8 system mode ignores mounted fonts; Q9 production server only.
- Security controls S1-S11 are part of the plan.
## Implementation status (engineer)
- All 12 chunks done (ADR, settings, scanner, shared entry, books, serving + index, browser index, fonts, e2e, budget fix, image, compose, docs). Lint, typecheck, unit tests, build and the reader e2e pass.
- S4 memory smoke (`apps/reader/tools/smoke/mounted-resources.sh`, `--memory 256m`, worst-case folder): books total 64 MiB → cgroup memory.peak 207 MiB (VmHWM 243 MiB, docker stats 188 MiB), over the ~200 MiB condition; books total 32 MiB → memory.peak 167 MiB (VmHWM 215 MiB, docker stats 160 MiB). Baseline without a mount: VmHWM 81 MiB. Per Gate 2 Q3 the books total is 32 MiB; the smoke PASSes.
- The smoke ran against an image built locally from a copy of the Dockerfile whose base is pulled from mirror.gcr.io with the same pinned digest, because docker.io pulls fail with 401 on this machine (Docker Desktop credentials). The real Dockerfile was not run end to end through docker.io here.
- POSIX-only unit tests (symlink, FIFO, unreadable file) skip on Windows; the container smoke covers symlinks and a FIFO on Linux.
## QA verdict (round 1)
- PASS: lint, typecheck, build, unit tests (4 POSIX-only scan tests skipped on Windows), reader e2e 32/32, both compose configs, and the container smoke (PASS, cgroup peak 164 MiB at 32 MiB books; image built from the Dockerfile with the base from mirror.gcr.io at the pinned digest). Acceptance criteria 16/16 met. Three non-blocking advisories in the PR comment (files-map clash check, symlinked subfolder not in the smoke, smoke hang with bind mounts from %TEMP%).
## Fix round 1 (engineer, user asked at Gate 3 to fix all advisories)
- Security L (README): mounted books are reachable with `READER_LIBRARY=off` and `single-book`; a font replacing a bundled family can show other words.
- Security L (`scan.ts`): bytes read before a failed read are charged to the byte budget (a read fails only below `limit`, so the budget is never overshot).
- QA 1 (`run.ts`): a mounted book or font at the path of a `dist/` file is `Startup error: a mounted book or font has the path of a file in dist/ (rebuild the reader)` (architecture 4.1 step 7), listed in docs/startup-errors.md.
- QA 2/3 (smoke): `books/` and `fonts/` as symlinks are checked (Startup error, exit 1); each `docker run` is cut after `RUN_TIMEOUT` (60 s) and retried; the bind-mounted folder defaults to the git-ignored `apps/reader/tools/smoke/.work/`.
- QA e2e-in-main-checkout: no absolute path in the repo. The worktree sits inside the main checkout; without its own `pnpm install`, Node resolves packages from the main checkout's `node_modules` (seen in this run: vitest loaded from it before the install). Documented in the README "End-to-end checks".
- Smoke memory: 6 runs gave cgroup peaks of 201 (first run after the image build), 177, 175, 176 MiB with the fixed image, and 178 and 164 MiB with the pre-fix image `reader-smoke:177`. The 200 MiB gate has little margin; the fix changes no memory path.
## QA verdict (round 2)
- PASS on head 3093e60: lint, typecheck, build, unit tests (reader 2061 passed + 4 POSIX-only skips on Windows), reader e2e 32/32, both compose configs, and the container smoke 4 of 4 times (image built from a temporary Dockerfile copy with the base from mirror.gcr.io at the pinned digest). Acceptance criteria 16/16 met. All 5 fix-round advisories verified, with tests. All 28 commits signed.
- Memory margin: worst-case cgroup memory.peak 165, 165, 164, 166 MiB (gate 200 MiB). The engineer's single 201 MiB reading did not reproduce (my first run after a build also gave 165). Likely page cache charged to the cgroup. The gate is not flaky in normal use. Optional advisory: gate on memory.stat `anon` or re-run once before failing.
## Open questions
- none
## Deviations from plan
- Stacked on feat/176-reader-fonts (depends on #176). Builds on ADR 0034 and #176 security controls C1-C15 as #176 finally lands. #176 merged in twice (bd233e4 and a later merge of its QA docs commit).
- F2 (refuse every symlink, via lstat + O_NOFOLLOW) instead of the plan's F1 (user, Gate 2).
- Mounted paths use 32 hex characters of SHA-256 (security L2), not 16; a hash clash is a per-file rejection, not the planned `fileClash` startup error.
- Books read budget 32 MiB, not 64 MiB: the S4 smoke measured 207 MiB at 64 MiB (Gate 2 Q3 fallback). Extra commit `fix(reader): read at most 32 MiB of mounted books`.
- An entries cap per subfolder over all levels (books 2,000, fonts 200) for S3/L3.
- `src/content/loader.ts` changed (planned unchanged): the L7 check that a loaded document's contentId is the requested one.
- `boot()` gained a `libraryIssue` parameter so a bad injected index shows the library error.
- `prepareFonts` returns `replaced` (for the replace log lines) and takes the role overrides.
- Extra commit `test(reader): keep the dev/ino swap test exact for large inode numbers` (Windows inode numbers above 2^53).
- README env rows (chunk 2) and `docs/startup-errors.md` rows (chunks 2, 6, 8) were added with the code, so the drift-guard tests kept passing; the docs chunk added the rest.
- The smoke script retries `docker run` (Docker Desktop on Windows sometimes drops the first create of a fresh bind mount); fix round 1 adds a `timeout` per attempt and a repo work folder.
- Fix round 1: new Startup error text `fileClash` (planned as `fileClash` in architecture.md, dropped in implementation, now added for the files map). README and the Playwright config comment now say to run the e2e inside `apps/reader`.
