# Security review (plan): #180 reader fonts: address #176 review advisories

- Mode: plan, round 1
- Reviewed: [`architecture.md`](architecture.md), [`spec.md`](spec.md),
  [#176 security review](../176/security.md), [ADR 0034](../../decisions/0034-reader-web-fonts-and-delivery-modes.md),
  and the current code: `apps/reader/tools/fonts/build-fonts.ts`,
  `apps/reader/tools/author/cli.ts` (`isMain()`), `apps/reader/server/{fonts,headers}.ts`,
  `apps/reader/test/{fonts-server,server-run}.node.test.ts`,
  `apps/reader/e2e/fonts.spec.ts`, `apps/reader/e2e/helpers/fixtures.ts`
- Verdict: **PASS** (critical 0, high 0, medium 0, low 6)

The plan only tightens things: the CSP gets narrower in `google` mode, the
font tool gets a real streaming cap and cleans up after itself. No new
dependency, no new route, no change to `self`/`system`. The findings are
gaps in what the plan says. The required controls below close them.

## 1. Assets and trust boundaries

| Asset | Why it matters |
|---|---|
| The reader CSP in `google` mode | Limits what a modified or spoofed Google response can load |
| `apps/reader/fonts/` (committed WOFF2, `OFL.txt`, `fonts.json`) | Third-party binaries shipped to every browser |
| The developer machine running the font tool | Downloads untrusted bytes, then runs a parser on them (in a container) |

Trust boundaries (unchanged from #176):

1. Internet (`raw.githubusercontent.com`) → font tool → temp dir → container → committed files.
2. Google (`fonts.googleapis.com`, `fonts.gstatic.com`) → browser, `google` mode only.

## 2. Threats (brief)

| # | Who | Can do what | Covered by |
|---|---|---|---|
| T1 | Compromised/MITM'd download host | Send an endless or huge (or gzip-bomb) body to exhaust memory on the dev machine | Streaming cap on **decoded** bytes (R3, R4) |
| T2 | Same | Send altered bytes for the parser in the container | SHA-256 before anything is written or parsed (C9, R5) |
| T3 | Same | Redirect the download elsewhere | `redirect: 'error'` (R2) |
| T4 | A bug in the new error path | Leave partial output in `apps/reader/fonts`, or temp files with downloaded bytes | Writes only after every check (R6), `finally` cleanup (R1) |
| T5 | Altered Google CSS response / other paths on `fonts.googleapis.com` | Load a stylesheet from another path on the host | Narrowed `style-src` (R8, R9) |

## 3. CSP narrowing: feasibility check

I agree with architecture section 3. Under CSP Level 3 ("Does url match
expression in origin with redirect count"):

- A source path not ending in `/` must equal the URL's path exactly.
  `https://fonts.googleapis.com/css2` matches
  `/css2?family=...&display=swap` (the query is not part of the path) and
  nothing else on the host (`/css`, `/css2/`, `/icon`, ...).
- After a redirect the path part is skipped and only scheme/host/port are
  checked, so a same-host redirect still loads and an off-host one is
  blocked: no regression against the origin-only source of today.
- `font-src`, the `preconnect` (not governed by `style-src`) and the
  `self`/`system` directives are unaffected by the change.
- The existing e2e test is a real check: Chromium applies CSP before
  Playwright's `route` sees the request, the fixture guard fails on any
  `securitypolicyviolation`, and `loaded` must equal both families.
- Failure mode is availability only: if Google ever moved the stylesheet,
  the fallback stack applies. Not a security risk.

## 4. Findings in the plan

| # | Severity | Location | Issue (scenario) | Fix |
|---|---|---|---|---|
| L1 | Low | architecture 1, `runFontsTool(argv, deps)`; `build-fonts.ts:175` | `parseArgs` today reads `process.argv` implicitly. If `runFontsTool` doesn't pass `argv` through, a test calling `runFontsTool(['--check'])` runs under vitest's argv: either it throws on unknown options, or, worse, `--check` is lost and a run that got past the checks would write into the real `apps/reader/fonts`. | R7: `parseArgs({ args: argv, options, strict: true, allowPositionals: false })`. |
| L2 | Low | architecture 2, `content-length` pre-check | Node's `fetch` decompresses `gzip`/`br` bodies; `content-length` is the **encoded** size. It is only a lower bound, so it must never replace the streaming count (a small gzip body can expand far past the cap). A malformed value (`abc`, negative) must not skip anything. | R3, R4. |
| L3 | Low | architecture 2, `reader.cancel()` wrapped | A broad `try/catch` around the read loop or `cancel()` could swallow the `FontsToolError` and let a too-large or mismatched download continue. | R4: the `try/catch` wraps only `reader.cancel()` (and ignores only its rejection); `fail` is called outside it. |
| L4 | Low | `fontLinksHtml` (`server/fonts.ts:254-258`) after the rename | The plan renames `GOOGLE_STYLE_ORIGIN`. If the `<link>` check is rewritten as `new URL(url).origin !== GOOGLE_STYLE_SOURCE` it always fails (availability); if it drops the origin check it relies on `startsWith` alone. | R9: check `origin + pathname` of the parsed URL equals `GOOGLE_STYLE_SOURCE`, plus the existing `startsWith(GOOGLE_CSS_BASE)`. |
| L5 | Low | `build-fonts.ts` `download` (no timeout) | A host that drips one byte at a time never reaches the cap and hangs the tool forever. Manual tool, the developer can Ctrl-C, so advisory only. | A1. |
| L6 | Low | `build-fonts.ts:229-238` write phase (pre-existing) | An I/O error midway through writing leaves some new and some old files in `apps/reader/fonts`. Every download, hash and container step finishes before the first write, so no attacker-controlled data gets there; git restores the rest. | A2. Keep the ordering (R6). |

## 5. Required controls (part of the plan)

The engineer implements all of these; I check each in code mode.

**Font tool: errors and cleanup (AC1)**

- **R1. Cleanup on every failure.** `fail()` throws `FontsToolError`; no
  `process.exit` anywhere in `build-fonts.ts`. The `try/finally` with
  `rmSync(work, { recursive: true, force: true })` encloses every step
  that writes to `work` (download, build, compare, write). `runFontsTool`
  catches **only** `FontsToolError` (writes `fonts: <message>\n`, returns
  `1`); anything else is rethrown after `finally` ran. The `isMain()` guard
  is copied from `tools/author/cli.ts` (win32 case-insensitive), so
  importing the module runs nothing.
- **R7. Arguments.** `parseArgs` gets `args: argv` and `strict: true`; no
  read of `process.argv` inside `runFontsTool`. Tests always pass
  `--check` and assert `fonts.json`'s hash is unchanged after the run.

**Font tool: download (AC2)**

- **R2. Redirects refused** (`redirect: 'error'`), unchanged; test asserts
  the init the fake `fetch` received.
- **R3. Cap on decoded bytes while streaming.** The byte count is the sum
  of `chunk.byteLength` from `response.body.getReader()` (decoded bytes),
  checked after every chunk; as soon as it exceeds `maxDownloadBytes` the
  reader is cancelled, the request aborted, and the tool fails with
  `download too large: <url>`. No `arrayBuffer()`, `text()`, `blob()` or
  other whole-body read anywhere in `download`. `response.body === null`
  fails.
- **R4. `content-length` is only an early exit.** Parsed only if it matches
  `^\d+$`; a larger value fails before reading; any other value (missing,
  malformed, smaller) changes nothing and the streaming cap (R3) still
  applies. The `try/catch` around `reader.cancel()` is the only catch in
  `download` and never contains `fail()`.
- **R5. Hash before use.** SHA-256 of the complete buffer is compared
  before `download` returns; nothing is written to `in/` or passed to
  Docker unless it matches (C9 of #176, unchanged). Test asserts the fake
  `fetch` was called once and the run stopped there.
- **R6. No write into `apps/reader/fonts` before every check passed.**
  The ordering stays: all downloads, hashes, licence checks and container
  runs complete before the first write to `fontsDir`/`fonts.json`. Tests
  for AC1/AC2 leave `tmpRoot` empty and `apps/reader/fonts` unchanged.

**CSP (AC3)**

- **R8. Exact source.** `fontDirectives('google').styleSrc` is exactly
  `style-src 'self' https://fonts.googleapis.com/css2` (no trailing slash, no
  wildcard), from one exported constant that also builds
  `GOOGLE_CSS_BASE`. `font-src 'self' https://fonts.gstatic.com` and the
  `self`/`system` CSP are byte-identical to today (existing literal tests
  stay and pass). Still the only CSP builder (headers.ts, server and
  preview/dev).
- **R9. Link and CSP can't drift.** `fontLinksHtml('google', …)` keeps
  `startsWith(GOOGLE_CSS_BASE)` and checks
  `` `${u.origin}${u.pathname}` === GOOGLE_STYLE_SOURCE `` on the parsed URL;
  the existing refusal tests (`fonts.googleapis.com.evil.example/css2`,
  `/css?family=x`) still pass. Unit test: `googleStylesheetUrl`'s
  origin+pathname equals `GOOGLE_STYLE_SOURCE`. Literal tests updated in
  `fonts-server`, `server-run` and e2e; the e2e Google test still loads
  both families with zero violations.
- **R10. Docs.** ADR 0034 amendment and the CSP tables
  (ADR Modes table, `apps/reader/README.md`, `docs/conventions.md`) show
  the same literal as the code.

## 6. Advisories (non-blocking)

- **A1 (L5).** Add a total timeout to each download, e.g.
  `AbortSignal.any([controller.signal, AbortSignal.timeout(120_000)])`,
  failing with `download timed out: <url>`.
- **A2 (L6).** Optionally write the new files to a staging dir inside the
  work dir and copy them only after all succeed; or just document "on an
  I/O error, `git checkout apps/reader/fonts`". Not required.
- **A3.** Error messages contain only URLs and hashes from the committed
  manifest; no secrets or user data. Keep it that way.

## 7. What I will check in code mode

- R1-R10 each implemented and tested; no `process.exit`, no whole-body
  read, no broad `catch` in `build-fonts.ts`.
- `fonts-tool.node.test.ts`: mismatch, 404, endless stream (pull count
  bounded, `cancel` called), declared too large (zero pulls), `tmpRoot`
  empty, `fonts.json` hash unchanged, the test never reaches `docker`.
- CSP literals in all three modes; `GOOGLE_STYLE_SOURCE` used by both the
  CSP and the link; refusal tests unchanged.
- gitleaks on the PR commits, semgrep on changed files, `npm audit` (no
  lockfile change expected).
