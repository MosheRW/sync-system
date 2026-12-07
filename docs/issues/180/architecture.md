# Architecture: #180 reader fonts: address #176 review advisories

Path: fast. Branch `chore/180-reader-fonts-advisories`, stacked on
`feat/176-reader-fonts` (PR #178). Spec: [spec.md](spec.md).

## Repo layout

`monorepo` (pnpm workspaces, `pnpm-workspace.yaml`; no submodules). Only
`apps/reader` is touched (plus `docs/`). Checks: `pnpm lint`,
`pnpm typecheck`, `pnpm test`, `pnpm build` at the root, and
`pnpm --filter @mosherw/sync-system-reader test:e2e`.

**Environment caveat:** docker.io pulls fail with 401 here, so neither the
reader image nor the font tool's Docker image can be built locally. Nothing
in this plan needs either: the font tool tests stop before any `docker` call,
and the CSP change is covered by unit, server-run and e2e tests against the
built server. Don't re-run `fonts --check` (it needs Docker); the committed
font files don't change.

Decisions: none open (the CSP narrowing is an amendment to accepted ADR
0034, not a new choice; see item 3).

## 1. `fail()` must not skip the `finally` cleanup

`apps/reader/tools/fonts/build-fonts.ts`: `fail()` calls `process.exit(1)`,
which ends the process inside `try` so `rmSync(work)` in `finally` never
runs and the `reader-fonts-*` temp dir stays behind.

Approach, following the existing `tools/author/cli.ts` pattern
(`runCli` + `isMain()` + `process.exitCode`):

- `class FontsToolError extends Error`; `fail(message): never` throws it.
- `main()` becomes the exported `runFontsTool(argv, deps): Promise<number>`.
  It catches `FontsToolError` at the top, writes exactly
  `fonts: <message>\n` to `deps.stderr` (same text as today) and returns `1`;
  success returns `0`. Any other error is rethrown (Node prints it and exits
  non-zero, as now). The `try/finally` around the work dir is unchanged, so
  the cleanup now runs on every failure.
- `deps` (all optional, defaulting to the real ones): `fetch`, `tmpRoot`
  (default `os.tmpdir()`), `maxDownloadBytes` (default `MAX_DOWNLOAD_BYTES`),
  `stdout`, `stderr`. Docker is not injected: every failure tested happens
  before the first `docker` call.
- Bottom of the file: `if (isMain()) process.exitCode = await runFontsTool(process.argv.slice(2))`
  (copy `isMain()` from `tools/author/cli.ts`, including its win32
  case-insensitive compare). Importing the module in a test then runs nothing.
- `readerRoot()` and `docker()` keep calling `fail()`; they now throw.

## 2. Streaming size cap

`download(url, expected, deps)`:

- `fetch(url, { redirect: 'error', signal })` with an `AbortController`
  (redirect refusal unchanged).
- `!response.ok` → `fail` as today. `response.body === null` → `fail('empty response: <url>')`.
- If `content-length` is present and larger than the cap → abort and
  `fail('download too large: <url>')` before reading.
- Read `response.body.getReader()` chunk by chunk, summing `byteLength`.
  As soon as the sum exceeds the cap: `await reader.cancel()`,
  `controller.abort()`, `fail('download too large: <url>')` (same message as
  today). Otherwise collect chunks and `Buffer.concat` them at the end.
- SHA-256 is computed on the complete buffer and compared **before** the
  buffer is returned, so nothing is written to `in/` or parsed by the
  container unless it matches (C9 unchanged).

## 3. CSP `style-src` narrowed to `/css2` (feasible: do it)

Feasibility (CSP Level 3, "Does url match expression in origin with
redirect count"):

- A source expression with a path that does not end in `/` matches only a
  URL whose path is exactly that path. `https://fonts.googleapis.com/css2`
  matches `https://fonts.googleapis.com/css2?family=...&display=swap`: the
  query is not part of the path and is ignored. No other path on the host
  (e.g. `/css`, `/css2/x`, `/icon`) matches.
- Redirects: for a redirected request, path matching is skipped and only
  scheme/host/port are checked, so a same-host redirect still loads and an
  off-host one is blocked, exactly as with the origin-only source today.
  `/css2` serves the stylesheet directly (200), so no redirect is involved.
- The Google stylesheet contains only `@font-face` rules with
  `fonts.gstatic.com` URLs (governed by `font-src`, unchanged); it has no
  `@import`, so nothing else on `fonts.googleapis.com` needs `style-src`.
- The `preconnect` to `fonts.gstatic.com` is not governed by `style-src`.
- Path-restricted sources have been supported since CSP2 in all evergreen
  browsers. The e2e test proves it in Chromium: Playwright's `route` runs
  after the CSP check, and the fixture guard fails the test on any
  `securitypolicyviolation`, so "zero violations with the narrowed CSP" is a
  real check.

Change in `apps/reader/server/fonts.ts`:

- `GOOGLE_STYLE_ORIGIN` → `GOOGLE_STYLE_SOURCE = 'https://fonts.googleapis.com/css2'`
  (exported), and `GOOGLE_CSS_BASE = `${GOOGLE_STYLE_SOURCE}?`` so the
  `<link>` URL and the CSP source can never drift apart.
- `fontDirectives('google').styleSrc` = `style-src 'self' https://fonts.googleapis.com/css2`.
  `font-src` and the `self`/`system` modes are byte-identical to today.

No negative e2e (a blocked `/css` stylesheet) is added: the shared fixture
guard fails any test with a CSP violation and has no allow-list by design.
The unit test pins the literal instead.

ADR 0034: add `## Amendment (#180, 2026-12-07)` at the end (format as in
ADR 0016), stating the narrowed `style-src`, why (security #176 L3/A1), the
CSP3 exact-path/redirect reasoning in two lines, and that the decision is
otherwise unchanged; update the `google` row of the Modes table to the new
CSP text (the table is the reference readers use). No new ADR: the mode,
origins and directives are unchanged, only tighter.

## 4. Cosmetic

- `apps/reader/fonts/README.md`: one line (end of the intro or after the
  Provenance paragraph): the bundled Noto subsets have no `tnum` feature,
  but their default digits are already equal-width (advance width: sans 400
  = 576, sans 700 = 582, serif 400 = 559 units), so counters don't shift.
  Also extend the existing "stops on a mismatch" sentence with "or when a
  download exceeds 16 MiB (checked while streaming)".
- **PR #178 body (not a commit):** the engineer runs
  `gh pr view 178 --json body --jq .body > <scratch>/pr-178.md`, changes
  only (a) the ADR 0034 status to `Accepted` and (b) the 12 chunk checkboxes
  `- [ ]` → `- [x]`, diffs the file against the original to confirm nothing
  else changed, then `gh pr edit 178 --body-file <scratch>/pr-178.md`.

## Files to change

| File | Change |
|---|---|
| `apps/reader/tools/fonts/build-fonts.ts` | `FontsToolError`; `fail` throws; exported `runFontsTool(argv, deps)`, `download` with streaming cap; `isMain()` guard |
| `apps/reader/test/fonts-tool.node.test.ts` (new) | tests for items 1 and 2 |
| `apps/reader/server/fonts.ts` | `GOOGLE_STYLE_SOURCE` with `/css2`; `GOOGLE_CSS_BASE` derived from it |
| `apps/reader/test/fonts-server.node.test.ts` | literal `style-src` in the "google changes only…" test; new assertion that `googleStylesheetUrl` origin+pathname equals `GOOGLE_STYLE_SOURCE` |
| `apps/reader/test/server-run.node.test.ts` | literal `style-src ... /css2;` |
| `apps/reader/e2e/fonts.spec.ts` | `.replace(...)` literal to `/css2`; test title "two Google sources" |
| `docs/decisions/0034-reader-web-fonts-and-delivery-modes.md` | Amendment section; Modes table `google` CSP |
| `docs/conventions.md` | fonts bullet: `https://fonts.googleapis.com/css2` (path-restricted) and `https://fonts.gstatic.com` |
| `apps/reader/README.md` | CSP table `google` row `style-src` |
| `apps/reader/fonts/README.md` | `tnum` line; size cap phrase |

Data model: none. Contracts: none (CSP header content changes only in
`google` mode, tighter). Docker impact: none (the font tool's Dockerfile and
container arguments are unchanged; the reader image is unchanged).

Docs impact: ADR 0034 amendment, `docs/conventions.md`,
`apps/reader/README.md`, `apps/reader/fonts/README.md`.

## Test plan

| AC | Test |
|---|---|
| 1. temp dir removed on failure, same message, non-zero | `fonts-tool.node.test.ts`: `runFontsTool(['--check'], { fetch: returns 200 with wrong bytes, tmpRoot: fresh mkdtemp, stderr: collector })` → resolves `1`; stderr equals `fonts: SHA-256 mismatch for <first source url>: expected <sha>, got <sha>\n`; `readdirSync(tmpRoot)` is empty. `--check` so a bug can never write into `apps/reader/fonts`. Also `git status` of `apps/reader/fonts` unchanged (assert the manifest file's hash before/after). |
| 1. other failures | `fetch` returning 404 → `1`, `fonts: download failed (404): <url>\n`, tmpRoot empty. |
| 2. over-cap aborts while streaming | `download`-level via `runFontsTool` with `maxDownloadBytes: 1024` and a `ReadableStream` whose `pull` enqueues 512-byte chunks forever and counts pulls/records `cancel`: resolves `1`, stderr `fonts: download too large: <url>\n`, pulls ≤ 4, `cancel` called, tmpRoot empty. |
| 2. declared too large | `content-length: 2048` with cap 1024 → `1`, too large, body never read (pull count 0). |
| 2. redirect refusal unchanged | the fake `fetch` records its init: `redirect === 'error'` and a `signal` is passed. |
| 2. SHA before parse | covered by the mismatch case: nothing is written under tmpRoot (it's removed) and docker is never reached (fake fetch is the only I/O; the test would hang/fail on a real `docker build` otherwise; additionally assert the call count of the fake fetch is 1). |
| 3. narrowed CSP | `fonts-server.node.test.ts` changed-directives literal; `server-run.node.test.ts` literal; `googleStylesheetUrl` matches `GOOGLE_STYLE_SOURCE`; e2e `fonts.spec.ts` google: fonts load with zero CSP/TT violations (existing test, now under the narrowed CSP), CSP literal equality test, offline fallback test unchanged. `self`/`system` byte-identical tests unchanged and must still pass. |
| 4. docs | `readme.node.test.ts` still passes (if it checks the CSP table, it now checks the new text); PR #178 body diff shows only the status and checkbox lines changed. |

Commands: `pnpm lint && pnpm typecheck && pnpm test && pnpm build`, then
`pnpm --filter @mosherw/sync-system-reader test:e2e`. Also
`pnpm --filter @mosherw/sync-system-reader exec tsc -p tsconfig.tools.json --noEmit`
(part of `typecheck`) so the tool still compiles.

## Risks / edge cases

- Top-level `await main()` today: forgetting the `isMain()` guard would run
  the tool on test import (network + Docker). The guard is required in
  chunk 1.
- On Windows `process.argv[1]` casing differs; reuse the author CLI's
  `isMain()` exactly.
- `reader.cancel()` may reject if the stream already errored; wrap it so the
  "too large" error is the one reported.
- A future Google change that `@import`s another path or redirects across
  hosts would be blocked; the e2e fixture can't detect that, but the
  fallback stack applies (fonts degrade, nothing breaks).

## Security

Security-sensitive: yes
- CSP (`style-src` in `google` mode, `apps/reader/server/fonts.ts`): tightened.
- Download handling of untrusted binaries in the font tool
  (`build-fonts.ts`): redirect refusal, streaming size cap, SHA-256 before
  parsing; no new dependency.

Implementer model: opus
Reason: security-sensitive (CSP and untrusted-download handling); small and
well-specified, but the hard rule excludes sonnet.

## Implementation chunks

1. `fix(reader): let the font tool clean up its temp dir on failure`
   (`FontsToolError`, `runFontsTool`, `isMain()`, tests for AC1)
2. `fix(reader): enforce the font download size cap while streaming`
   (`download` rewrite, tests for AC2)
3. `fix(reader): restrict google-mode style-src to the css2 path`
   (`server/fonts.ts`, unit, server-run and e2e literals)
4. `docs(reader): amend adr 0034 and note digit widths and the size cap`
   (ADR 0034 amendment + table, `docs/conventions.md`, `apps/reader/README.md`,
   `apps/reader/fonts/README.md`)
Added at Gate 2 (user decision, advisories A1 and A2 of `security.md`),
committed after chunk 2 as their own `fix(reader)` commits:

- A1. `fix(reader): time out a stalled font download` (2-minute total limit
  per download, injectable; test: stalled headers and stalled body fail
  with `download timed out`, temp dir removed)
- A2. `fix(reader): stage the font tool's output before swapping it in`
  (`writeFonts` writes into a staging copy next to `apps/reader/fonts`, then
  swaps it in; tests on temp dirs: a failed write or swap leaves the folder
  unchanged)

5. Not a commit: update PR #178's body (ADR 0034 Accepted, 12 chunk boxes
   ticked) with `gh pr edit 178 --body-file`.
