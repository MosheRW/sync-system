# Security review (plan): #176 reader fonts

- Mode: plan, round 1
- Reviewed: [`architecture.md`](architecture.md), [ADR 0034](../../decisions/0034-reader-web-fonts-and-delivery-modes.md),
  [`spec.md`](spec.md), [`design.md`](design.md), and the code the plan
  touches (`apps/reader/server/{headers,html,run,handler,static-files}.ts`,
  `apps/reader/plugins/library.ts`, `apps/reader/src/config/schema.ts`)
- Verdict: **PASS** (critical 0, high 0, medium 3, low 6)

The plan keeps the default CSP byte-identical, adds no script and no npm
dependency, serves only from the in-memory map, and treats the face list as
untrusted input from the start. No blocking problems. The findings below are
gaps in what the plan says, not flaws in its approach; the required controls
close them.

## 1. Assets and trust boundaries

| Asset | Why it matters |
|---|---|
| The CSP and Trusted Types (ADR 0006, #21) | The reader's main XSS defence; `style-src`/`font-src` change in one mode |
| `index.html` as served | Gains a second server-filled placeholder (`<link>` tags) |
| The font stylesheet (`/assets/fonts/fonts-<hash>.css`) | New server-generated CSS from manifest data; #177 will feed it host-mounted data |
| Committed WOFF2 binaries and `OFL.txt` | Third-party binaries shipped to every browser; can't be reviewed by diff |
| The font tool (`tools/fonts/`) | Downloads from the network and runs a Python toolchain on a dev machine |
| Readers' IP and user agent | Sent to Google in `google` mode |

Trust boundaries:

1. Operator env (`READER_FONTS`) → server config (startup only).
2. Build output (`dist/font-index.json`, committed manifest) → server →
   HTML and CSS sent to browsers. Trusted today (committed); **untrusted from
   #177** (host-mounted files), so validators must assume hostile input now.
3. Google (`fonts.googleapis.com`, `fonts.gstatic.com`) → browser, only in
   `google` mode, without SRI.
4. Internet (GitHub raw, PyPI, Docker Hub) → the font tool → committed binaries.

## 2. Threats (STRIDE, brief)

| # | Who | Can do what, to what | Covered by |
|---|---|---|---|
| T1 | Anyone controlling manifest/index data (a bad commit today, a mounted folder in #177) | Break out of a CSS string or comment and inject rules (UI redress, `@import`, CSS exfiltration within CSP) | Validators (ADR 0034) + C1-C4 below |
| T2 | Same | Break out of a `<link>` attribute and inject HTML into `index.html` (Trusted Types do not cover parser-inserted markup) | Validation + attribute escaping + C5, C6 |
| T3 | Same, at build time | Make the plugin emit an arbitrary file (path in manifest) into `dist/`, which the server then serves | C7 |
| T4 | Upstream compromise (GitHub path, PyPI, Docker Hub) | Ship a malicious font or tool | Commit + SHA-256 pins, digest, `--require-hashes`, `--network none`; C9-C11 |
| T5 | Google, or whoever controls its CSS response | Serve different CSS (no SRI possible): content spoofing via CSS, requests only to Google origins | CSP limits; A1, A3 |
| T6 | Google / third parties | Observe readers' IP, UA, page language, load times | Opt-in, documented; A2 |
| T7 | A config mistake | Widen the CSP in `self`/`system`, or by a value from the env | Enum-only mode, constant origins; C8 |
| T8 | Request sender | Path traversal / odd paths to the new routes | In-memory map only (unchanged); C12 for dev |

## 3. Findings in the plan

| # | Severity | Location | Issue (attack scenario) | Fix |
|---|---|---|---|---|
| M1 | Medium | ADR 0034 "Licences"/"Open list"; architecture 4 `renderFontCss({ licences })`, 6 `font-index.json` `licences[].copyright` | The licence **comment** at the top of the CSS embeds `copyright` (and path/SPDX) from the index, but the validator list only covers family, weight, style, range and path. A `copyright` containing `*/` ends the comment and injects arbitrary CSS for every reader. Committed data today; a mounted folder (with its own `OFL.txt`/metadata) in #177. | Validate every string that reaches the CSS, including licence fields (C2), or emit only constant text plus a validated path in the comment. Test with `*/`. |
| M2 | Medium | Architecture 4 `validateFace` vs 6 `font-index.json` `path`; ADR "a URL path the server builds itself" | Contradiction: the ADR says the server builds the `url()` path, but the index carries a ready `path` and the plan only says "server-built path". If the server trusts `path` from the index (or from #177 data), a value like `x") ; } body{…` or `https://evil/` reaches `url()`. Also `roles` values go into `:root { --font-ui: '<ui>' }` and are not in the validator list. | C3 (rebuild or strictly match the path and require it to be a key in the served map) and C4 (roles validated and must name a known family). |
| M3 | Medium | ADR 0034 Consequences (Google mode privacy); README plan | The README will say Google mode sends IP/UA to Google, but not that in the EU this is personal data transferred without consent (e.g. LG München I, 3 O 17493/20, 2022, about exactly Google Fonts). Operators may enable it without knowing they likely need a legal basis/consent. | Docs (A2 made required): state plainly in the README next to `READER_FONTS` and in `docs/production.md` that `google` shares visitor IP and UA with Google, may need consent under GDPR, and that `self` (default) avoids it. No code change. |
| L1 | Low | Architecture 4 `renderIndexHtml(template, config, fontLinks)` | Two placeholders replaced in sequence: if implemented with `String.prototype.replace`, `$&`/`$'` in inserted text are expanded; if done one after another, inserted text containing the other placeholder could be replaced too. Not exploitable with validated values and escaped JSON, but brittle. | C6: locate both placeholders in the original template, check each occurs exactly once, splice with `slice` (as today), never `.replace` with a string. |
| L2 | Low | Architecture 2/5, plugin emits files from manifest | The manifest's `file`/`slug` are used to read and emit files. A `../` in either would emit any readable file into `dist/` and the server would then serve it publicly. Committed data, so low. | C7: strict schema patterns for `slug`, `file`, `subset`; resolve and assert the source stays under `apps/reader/fonts/<slug>/`. |
| L3 | Low | ADR 0034 Modes, CSP `google` | `style-src https://fonts.googleapis.com` allows any path on that host. A path-restricted source is tighter for free. | Optional (A1): `style-src 'self' https://fonts.googleapis.com/css2` (exact-path match). If the engineer adopts it, update ADR text and the literal test. |
| L4 | Low | Architecture 3.1 tool; `Dockerfile` | `--network none` is planned; the container otherwise runs as root with a writable FS while parsing downloaded binaries. | C11: `--user` non-root, `--read-only`, `--cap-drop ALL`, `--security-opt no-new-privileges`, input mounted read-only, only the output dir writable. |
| L5 | Low | Architecture 3.1, 9 "Malicious font files" | Committed binaries can't be reviewed by diff; the integrity test compares files with hashes written by the same tool. Reproducibility exists (`--check`) but nobody is required to run it. | C10: the engineer runs `--check` on a clean temp dir and pastes the result in the PR; README documents it for reviewers. |
| L6 | Low | Architecture 3.7 dev middleware | Dev serves `/assets/fonts/*` and `/fonts/*` "from memory"; if it ever falls back to joining the request path with a directory, it becomes a traversal on the dev server. | C12: dev middleware looks up an exact key in the same in-memory map; 404 otherwise. |

## 4. Required controls (part of the plan)

The engineer implements all of these; I check each in code mode.

**Rendering (CSS and HTML)**

- **C1. One validator gate.** Every face (bundled now, runtime in #177)
  passes `validateFace` before rendering; invalid faces are a `Startup error`
  (bundled) and never rendered. Validators are anchored, case-sensitive, and
  as in ADR 0034: family `^[A-Za-z0-9][A-Za-z0-9 ]{0,63}$`; weight integer
  1-1000; style exactly `normal`; unicode-range a comma-separated list of
  `U+[0-9A-F]{1,6}(-[0-9A-F]{1,6})?` with a bounded count (for example
  ≤ 64 entries) and no wildcards.
- **C2. No unvalidated string in the CSS.** The licence comment uses only
  constant text plus values that pass strict patterns (SPDX `^[A-Za-z0-9.+-]{1,32}$`,
  licence path per C3's pattern for `/fonts/<slug>/OFL.txt`), and the
  copyright line, if kept, matches a conservative pattern that excludes `*`,
  `/` followed by `*`, `\`, `<`, `>`, quotes, braces, `;` and control
  characters (or it is dropped from the CSS and kept only in `OFL.txt`/docs).
  Test: a copyright containing `*/ body{}` is refused.
- **C3. `url()` paths.** The path is rebuilt from validated parts
  (`slug` `^[a-z0-9]+(-[a-z0-9]+)*$`, weight, subset `^(hebrew|latin)$` for
  bundled faces, hash `^[0-9a-f]{16}$`) or the index value must equal that
  rebuilt path exactly; in both cases it must be a key in the served
  in-memory file map, else `Startup error`. Emitted as `url("<path>")`. No
  `local()`, no absolute URL, no scheme.
- **C4. Roles.** `roles.ui` and `roles.reading` pass the family validator
  and must name a family that has at least one validated face (`self`) or
  a Google family (`google`).
- **C5. `<link>` tags.** Built only from: the self CSS path (server-built,
  hash `^[0-9a-f]{16}$`) and the Google URL from the constant base
  `https://fonts.googleapis.com/css2?` plus validated family names
  (spaces → `+`, otherwise only `[A-Za-z0-9]`) and integer weights. Attribute
  values HTML-escaped (`& < > " '`). Unit test: `new URL(googleUrl).origin`
  is exactly `https://fonts.googleapis.com`; injection attempts (quote, `>`,
  newline) in family names are refused before rendering.
- **C6. Placeholders.** Both placeholders located in the original template,
  each exactly once (else `Startup error`), spliced with `slice`; never
  `String.replace` with a string replacement. Test: config values containing
  `<!--reader-fonts-->` and `$&` render literally (they are `<`-escaped
  anyway).

**Build**

- **C7. Manifest schema.** zod `.strict()` for `fonts.json` and
  `font-index.json` with the patterns above for `slug`, `file`
  (`^[a-z0-9-]+\.woff2$`), `subset`, `sha256` (`^[0-9a-f]{64}$`), size
  (positive integer). The plugin resolves each source file and asserts it is
  inside `apps/reader/fonts/<slug>/`; it emits only to the fixed
  `assets/fonts/` and `fonts/<slug>/OFL.txt` targets. `font-index.json` is in
  `NOT_SERVED` (test: `GET /font-index.json` → 404).

**CSP and config**

- **C8. CSP by enum only.** `contentSecurityPolicy` takes the parsed mode
  (`'self' | 'google' | 'system'`), switches exhaustively (unknown → throw),
  and the two Google origins are module constants. No env string reaches
  the CSP. Tests: literal string equality for `self` and `system` with
  today's output; `google` differs only in `style-src` and `font-src`;
  `require-trusted-types-for 'script'; trusted-types 'none'` present in all
  three; `script-src`, `img-src`, `connect-src`, `default-src` unchanged in
  `google`. Same function used by the preview/dev middleware (no second CSP
  builder).
- `READER_FONTS` stays server-only (not in `PublicConfig`), exact
  case-sensitive values through `parseChoice`, error text via `shown()`.

**Supply chain**

- **C9. Source pinning.** The tool downloads only from fixed
  `https://raw.githubusercontent.com/google/fonts/<40-hex commit>/…` URLs
  for the TTFs **and** the `OFL.txt` files, verifies each SHA-256 (values
  committed in the tool/manifest, never fetched) before anything parses
  them, and aborts on mismatch without writing outputs. The OFL texts'
  SHA-256 is in the manifest and checked by the `fonts-assets` test.
- **C10. Reproducibility evidence.** Engineer runs `build-fonts --check`
  from a clean state and records the result (all hashes equal) in the PR
  body or STATE; `apps/reader/fonts/README.md` documents how a reviewer
  repeats it. Output WOFF2 SHA-256 and sizes are in the manifest and the
  test fails on any mismatch or unlisted file.
- **C11. Tool container.** Base image pinned by digest
  (`python:<ver>-slim@sha256:…`); `pip install --require-hashes
  --only-binary=:all: --no-deps -r requirements.txt` with every package
  (fonttools, brotli) hash-pinned; run with `--network none --read-only
  --user <non-root uid> --cap-drop ALL --security-opt no-new-privileges`,
  sources mounted read-only, one writable output dir. The tool never runs
  in the build, CI or the reader image.
- No new npm dependency (the WOFF2 test reader uses `node:zlib` only and
  bounds-checks every offset/length it reads, throwing on out-of-range).

**Serving**

- **C12. Routes.** Font CSS, WOFF2 and `OFL.txt` are served only from the
  in-memory map (production and dev/preview alike); exact-key lookup, no
  file system access per request, existing security headers on every
  response; content types `text/css; charset=utf-8`, `font/woff2`,
  `text/plain; charset=utf-8`; `nosniff` unchanged.
- **C13. Self mode makes no third-party request.** Tests as planned: no
  `googleapis`/`gstatic` string in any served asset or HTML in `self`/
  `system`; e2e guard records zero non-loopback requests in `self`.
- **C14. Startup errors don't echo data.** The new `font-index.json`
  `Startup error` is a fixed message (no zod issue text, no file content).

**Docs**

- **C15 (= M3).** README/`docs/production.md`: Google mode shares visitor
  IP address and user agent with Google, likely needs consent (GDPR) in the
  EU, and is off by default; there is no SRI for Google's CSS, so `google`
  means trusting Google with the page's styling.

## 5. Advisories (non-blocking)

- **A1 (L3).** Restrict `style-src` to `https://fonts.googleapis.com/css2`.
- **A2.** Keep the `preconnect` to `fonts.gstatic.com` only in `google`
  mode (as planned). Gate 2 question "keep the preconnect?": security has no
  objection either way; it adds no exposure beyond what `google` mode
  already has.
- **A3.** In `google` mode a compromised or altered Google stylesheet can
  restyle or hide content (CSS-only redress) and make requests only to the
  two Google origins (`img-src`/`connect-src` stay `'self'`). Accepted risk
  of the opt-in; document it (C15).
- **A4 (#177, for that issue's plan).** Mounted fonts need: a size cap per
  file and in total, a count cap, `wOF2` magic check, no symlink following
  outside the mount, file names never used in URLs or CSS (server-built
  slug/hash only), load once at startup into the in-memory map, and the same
  validators (C1-C4). Mounted `OFL.txt`/metadata are untrusted text (M1).
- **A5.** The `system` value is a useful kill switch if a font ever turns out
  to be malformed; security supports keeping it (Gate 2 question).

## 6. What I will check in code mode

- C1-C15 each implemented and tested (injection tests for `}`, `;`, `'`,
  `"`, `*/`, `<`, newline, `url(`, `\`, absolute paths, bad ranges, weights
  out of range, unknown role family).
- `headers.ts` literal-string tests for all three modes; no new directive,
  no widened `script-src`/`connect-src`/`img-src`.
- `html.ts` splice logic and escaping; `run.ts` startup ordering (font index
  validated before listening).
- `static-files.ts` `NOT_SERVED`; dev/preview middleware path handling.
- Tool: pinned commit/hashes, Dockerfile digest, `requirements.txt` hashes,
  `docker run` flags; `--check` evidence in the PR.
- Committed WOFF2/OFL hashes match the manifest; no unlisted binaries.
- gitleaks on the PR commits, semgrep on changed files, `npm audit`
  (no lockfile change expected; any change is a finding to explain).
