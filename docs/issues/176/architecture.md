# Architecture: #176 reader fonts (free Hebrew and Latin, self-hosted or Google Fonts)

Spec: [`spec.md`](spec.md). Design: [`design.md`](design.md). ADR:
[0034](../../decisions/0034-reader-web-fonts-and-delivery-modes.md)
(Proposed). Follow-up stacked on this branch: #177 (host-mounted books and
fonts), not implemented here.

## 1. Repo layout

- Layout: `monorepo` (pnpm workspace, no submodules; `git submodule status`
  is empty).
- Touched package: `apps/reader` only (`@mosherw/sync-system-reader`).
  Checks: `pnpm --filter @mosherw/sync-system-reader typecheck`, `test`,
  `build`, `test:e2e` (after `build`); root `pnpm lint` (Prettier, link
  check) and `pnpm typecheck`.
- Also touched: `compose.production.yaml`, `deploy/production/production.env.example`,
  `docs/production.md` (pass the new variable through), and project docs.
- No other repo needs a change.

## 2. Decisions

- **ADR 0034 (Proposed)**, reader web fonts and delivery modes. Recommended:
  server-rendered `<link>` tags plus a startup-rendered same-origin
  stylesheet; committed pre-subset WOFF2 made by a pinned Docker tool; static
  400/700 instances; `READER_FONTS=self|google|system` (default `self`);
  OFL texts served at `/fonts/<slug>/OFL.txt`; size test at 300 KiB.
- **Font choice (user, before Gate 2): pairing A**, Noto Serif Hebrew
  (reading) + Noto Sans Hebrew (UI). Pairing B was considered and dropped
  by the user.

### Coverage verified by the architect (pairing A)

Checked with fontTools 4.59.2 on the `google/fonts` sources at commit
`4662aa00aa3c` (SHA-256 in ADR 0034), after instancing to `wght` 400 and 700
(`wdth` 100) and subsetting to the `hebrew` and `latin` ranges:

| File | Niqqud U+05B0-05C7 (required) | Cantillation U+0591-05AF (optional) | GPOS mark/mkmk | Latin U+0020-007E + quotes |
|---|---|---|---|---|
| Noto Serif Hebrew 400 / 700 | 24/24 | 31/31 | yes | complete |
| Noto Sans Hebrew 400 / 700 | 24/24 | 31/31 | yes | complete |

Not covered (fall back per character): U+FB37, FB3D, FB3F, FB42, FB45
(unassigned in Unicode anyway) and, in the Latin part, `¤ ¦ ¬ SHY ± ² ³ µ ¹
¼ ½ ¾`. The `en`/`he` UI strings use only U+2026, U+00B7 and U+05F3 outside
ASCII and Hebrew letters; all three are in the subsets.

Estimated size (Brotli of the subset TTFs as a proxy for WOFF2), all eight
files: **about 43 KB serif + 39 KB sans = about 82 KB**, far under the
300 KiB budget. The engineer records the real WOFF2 sizes.

For the record (user asked for B first): Frank Ruhl Libre misses U+05C4,
05C5, 05C6 and all cantillation; Assistant also misses U+05BD (meteg). Both
would fail the Gate 1 niqqud rule as written.

## 3. Approach

1. **Font files and manifest.** `apps/reader/fonts/fonts.json` (manifest,
   zod-validated at build) plus per family `apps/reader/fonts/<slug>/OFL.txt`
   and four WOFF2 files (`<slug>-<weight>-<subset>.woff2`). They are produced
   by `apps/reader/tools/fonts/`, a Node script that downloads the pinned
   sources, checks their SHA-256, and runs a pinned Docker image (Python base
   by digest, `fonttools` + `brotli` by version and hash, `--network none`)
   to instance (`fonttools varLib.instancer wght=<w> wdth=100`) and subset
   (`pyftsubset --unicodes=<range> --layout-features='*' --flavor=woff2
   --no-hinting --desubroutinize --name-IDs='*' --notdef-outline`). It
   writes the files and the hashes/sizes into the manifest. `--check`
   rebuilds into a temp dir and compares hashes. It runs by hand only (needs
   Docker and network), never in the build or CI.
2. **Build.** A new Vite plugin `readerFonts` (`apps/reader/plugins/fonts.ts`)
   validates the manifest and files (hash, size), emits each WOFF2 to
   `assets/fonts/<slug>-<weight>-<subset>-<sha256:16>.woff2` (immutable
   cache by the existing `assets/` rule), each licence to
   `fonts/<slug>/OFL.txt`, and `font-index.json` (faces with their served
   paths, roles, Google families, licence paths). `font-index.json` is added
   to the server's `NOT_SERVED` set.
3. **Config.** `READER_FONTS` (`self|google|system`, default `self`) is
   parsed with the existing `parseChoice` into `ReaderConfig.fonts` (server
   only; `PublicConfig` and `publicConfig()` stay unchanged: the browser never
   needs it). Added to `KNOWN_READER_VARIABLES`.
4. **Server.** New `apps/reader/server/fonts.ts`:
   - `readFontIndex(distDir)`: zod strict parse of `dist/font-index.json`;
     missing/invalid is a `Startup error` (new message in
     `STARTUP_MESSAGES`).
   - `validateFace(face)`: the strict validators of ADR 0034 (family,
     weight, style, unicode-range, server-built path). Used for every face.
   - `renderFontCss({ faces, roles, licences })`: the licence comment, the
     `@font-face` rules (`font-display: swap`) and
     `:root { --font-ui: '<ui>', var(--font-fallback); --font-reading: '<reading>', var(--font-fallback); }`.
     Faces are rendered only in `self` mode; roles in `self` and `google`.
   - `googleStylesheetUrl(families)`: `https://fonts.googleapis.com/css2?`
     + `family=<Name+With+Plus>:wght@400;700` per family (sorted, validated)
     + `&display=swap`.
   - `fontLinksHtml(mode, cssPath, googleUrl)`: the `<link>` tags (values
     attribute-escaped after validation); empty for `system`.
   - `fontStylesheetFile(css)`: the in-memory `StaticFile` at
     `/assets/fonts/fonts-<sha256:16>.css` (`text/css`, immutable).
   `run.ts` reads the index, builds faces (bundled only in #176; #177 appends
   runtime faces here), renders the CSS, adds it to the files map, renders
   `index.html` with both placeholders, and builds the CSP with the mode.
5. **HTML.** `index.html` gets `<!--reader-fonts-->` before
   `<!--reader-config-->`. `renderIndexHtml(template, config, fontLinks)`
   replaces both placeholders (each exactly once, else `Startup error`).
6. **CSP.** `contentSecurityPolicy({ srcOrigins, syncUrl, fonts })`:
   `self` and `system` produce today's exact string; `google` replaces only
   `style-src` and `font-src` with the two constants of ADR 0034.
7. **Dev and preview.** The plugin's `transformIndexHtml` (dev) and preview
   middleware render the same links and CSP from the same functions; dev
   serves `/assets/fonts/*` and `/fonts/*` from memory through a middleware
   (same paths as production).
8. **Tokens.** `tokens.css`: add `--font-fallback` (today's stack), remove
   the hard-coded `--font-ui` value (now from the served stylesheet),
   `--weight-strong: 700`. `global.css` body:
   `font-family: var(--font-ui, var(--font-fallback))`.
   `ReadingScreen.module.css` `.block`:
   `font-family: var(--font-reading, var(--font-fallback))`. Deviation from
   design 5.1 (family names in `tokens.css`): the names now come from the
   manifest so a pairing switch never touches CSS; the rendered result is the
   same.
9. **Niqqud visual check** (design 5.3): if marks of adjacent lines touch at
   default size or 200% zoom, add `--text-body-he-lh` / `--text-xl-he-lh`
   for `:lang(he)` blocks and log it in STATE "Deviations".

### Alternatives rejected

- `@font-face` in the Vite bundle + JS-inserted Google `<link>`: duplicate
  faces in Google mode, boot-path JS, closed list (ADR 0034 1b).
- `@fontsource/*` packages: a new third-party publisher for binaries we can
  pin ourselves (ADR 0034 2b).
- Build-time mode: needs a rebuild per mode, against ADR 0005.
- Preloading fonts: the server can't know the UI language; wrong-subset
  preloads waste bytes.

## 4. Files

Create:

- `docs/decisions/0034-reader-web-fonts-and-delivery-modes.md` (this plan)
- `apps/reader/fonts/fonts.json`: the manifest (pairing A)
- `apps/reader/fonts/noto-serif-hebrew/OFL.txt`, `.../noto-sans-hebrew/OFL.txt`
- `apps/reader/fonts/noto-serif-hebrew/noto-serif-hebrew-{400,700}-{hebrew,latin}.woff2` (4 files)
- `apps/reader/fonts/noto-sans-hebrew/noto-sans-hebrew-{400,700}-{hebrew,latin}.woff2` (4 files)
- `apps/reader/fonts/README.md`: provenance, how to regenerate, how to switch pairing
- `apps/reader/src/fonts/manifest.ts`: zod schema and types of the manifest and `font-index.json` (shared by plugin, server, tool, tests)
- `apps/reader/tools/fonts/build-fonts.ts`: download, verify, run the container, write files and manifest; `--check`
- `apps/reader/tools/fonts/Dockerfile`: Python base pinned by digest, `pip install --require-hashes -r requirements.txt`
- `apps/reader/tools/fonts/requirements.txt`: `fonttools==<x>` and `brotli==<y>` with `--hash=sha256:` lines
- `apps/reader/plugins/fonts.ts`: the `readerFonts` Vite plugin
- `apps/reader/server/fonts.ts`: index reader, validators, CSS/URL/link rendering
- `apps/reader/content/samples/pointed-he.json`: public-domain pointed Hebrew (Genesis 1:1-5 with niqqud, one cantillated verse, a mixed Hebrew/English/digits line, quotes)
- `apps/reader/test/fonts-assets.node.test.ts`: manifest, integrity, budget, licences, cmap coverage
- `apps/reader/test/fonts-server.node.test.ts`: validators, CSS, URL, links
- `apps/reader/test/fonts-plugin.node.test.ts`: plugin emit and dev middleware
- `apps/reader/test/helpers/woff2-cmap.ts`: minimal WOFF2 reader (header, table directory, `zlib.brotliDecompressSync`, `cmap` format 4/12, table tags) for tests; no dependency
- `apps/reader/e2e/fonts.spec.ts`: browser checks for all modes and fallback
- `apps/reader/e2e/fixtures/google-fonts.css`: fixture stylesheet for the routed Google mode

Modify:

- `apps/reader/index.html`: `<!--reader-fonts-->` placeholder
- `apps/reader/vite.config.ts`: register `readerFonts`
- `apps/reader/src/config/schema.ts`: `FONT_MODES`, `ReaderConfig.fonts`, `parseChoice` for `READER_FONTS`
- `apps/reader/src/config/known-vars.ts`: add `READER_FONTS`
- `apps/reader/server/headers.ts`: `fonts` mode in `ConnectSources`, Google constants
- `apps/reader/server/html.ts`: second placeholder, `renderIndexHtml(template, config, fontLinks)`
- `apps/reader/server/run.ts`: read font index, render CSS and links, pass mode to CSP, new startup message
- `apps/reader/server/static-files.ts`: `font-index.json` in `NOT_SERVED`
- `apps/reader/plugins/library.ts`: preview/dev HTML injection gets the font links and mode (or delegates to `readerFonts`)
- `apps/reader/src/styles/tokens.css`, `global.css`, `src/components/ReadingScreen.module.css`
- `apps/reader/tsconfig.tools.json` / `tsconfig.server.json`: include `src/fonts/manifest.ts` where needed
- `apps/reader/test/config-cases.ts`, `config.test.ts`, `unknown-vars.node.test.ts`, `server-html.node.test.ts`, `server-run.node.test.ts`, `server-handler.node.test.ts`, `build-output.node.test.ts`, `samples-fingerprint.node.test.ts`, `library-plugin.node.test.ts` (new sample), `readme.node.test.ts` (if it lists files), `startup-errors-doc.node.test.ts` (driven by the doc)
- `apps/reader/e2e/helpers/servers.ts`: `startReader` accepts extra env; `apps/reader/e2e/trusted-types.spec.ts`: `BOOKS` gains `samples/pointed-he`
- `apps/reader/Dockerfile`: licences label `GPL-3.0-only AND OFL-1.1`
- `compose.production.yaml`, `deploy/production/production.env.example`: pass `READER_FONTS` (empty = default)
- Docs: see section 8

## 5. Data model

No database, no content schema change. A new bundled sample book
(`samples/pointed-he`) is plain v1 content.

## 6. Contracts

### Env

| Variable | Values | Default | Invalid |
|---|---|---|---|
| `READER_FONTS` | `self` \| `google` \| `system` | `self` | `Config error: READER_FONTS "<value>" must be one of: self, google, system` (exit 1) |

### `dist/font-index.json` (build output, never served)

```json
{
  "v": 1,
  "roles": { "ui": "Noto Sans Hebrew", "reading": "Noto Serif Hebrew" },
  "faces": [
    { "family": "Noto Sans Hebrew", "weight": 400, "style": "normal",
      "subset": "hebrew", "unicodeRange": "U+0591-05C7, ...",
      "path": "/assets/fonts/noto-sans-hebrew-400-hebrew-<hash16>.woff2" }
  ],
  "google": [ { "family": "Noto Sans Hebrew", "weights": [400, 700] } ],
  "licences": [ { "family": "Noto Sans Hebrew", "spdx": "OFL-1.1",
      "copyright": "Copyright 2022 The Noto Project Authors (https://github.com/notofonts/hebrew)",
      "path": "/fonts/noto-sans-hebrew/OFL.txt" } ]
}
```

Strict zod schema in `src/fonts/manifest.ts`; unknown keys refused.

### HTTP (reader server)

| Path | Mode | Type | Cache |
|---|---|---|---|
| `/assets/fonts/fonts-<hash16>.css` | `self`, `google` | `text/css; charset=utf-8` | `public, max-age=31536000, immutable` |
| `/assets/fonts/<slug>-<w>-<subset>-<hash16>.woff2` | all (files exist; linked only in `self`) | `font/woff2` | immutable |
| `/fonts/<slug>/OFL.txt` | all | `text/plain; charset=utf-8` | `public, max-age=3600` |

All carry the existing security headers. GET/HEAD only, like every route.

### `index.html` `<head>` per mode

- `self`: `<link rel="stylesheet" href="/assets/fonts/fonts-<hash16>.css">`
- `google`: `<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>`,
  `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+Hebrew:wght@400;700&family=Noto+Serif+Hebrew:wght@400;700&display=swap" referrerpolicy="no-referrer">`,
  then the self stylesheet (roles only).
- `system`: nothing.

### CSP per mode

- `self`, `system`: byte-identical to today's `contentSecurityPolicy()`
  output for the same `srcOrigins`/`syncUrl`.
- `google`: identical except `style-src 'self' https://fonts.googleapis.com`
  and `font-src 'self' https://fonts.gstatic.com`.
- `require-trusted-types-for 'script'; trusted-types 'none'` in every mode.

## 7. Docker impact

Dockerfile: only the licences label (`GPL-3.0-only AND OFL-1.1`); the
existing `COPY apps/reader/` and `dist` copy already carry the fonts and
licences (about 85 KB plus two text files). `.dockerignore` excludes nothing
needed. Production compose and its env example pass `READER_FONTS` through
(`${READER_FONTS:-}`, empty means default). The nginx config needs no change
(it sets no CSP). `docker compose -f compose.production.yaml config` must
still pass.

## 8. Docs impact

- `docs/conventions.md` (chunk 1): Styling row (web fonts per ADR 0034,
  replaces "system font stack, no web fonts"), a "Reader fonts" row, a rule
  "the CSP widens `style-src`/`font-src` only in `READER_FONTS=google`, only
  by the two Google origins", next free ADR 0035.
- `docs/decisions/0002-styling-and-design-tokens.md` (chunk 1): status line
  notes "fonts (D5) superseded by 0034".
- `apps/reader/README.md`: `READER_FONTS` row and notes (privacy of Google
  mode, offline behaviour, fallback), CSP section per mode, a "Fonts and
  licences" section (families, OFL, served paths, measured size, how to
  switch pairing).
- `apps/reader/fonts/README.md`: provenance and the regeneration procedure.
- `docs/startup-errors.md`: the `READER_FONTS` config error and the
  `font-index.json` startup error.
- `docs/production.md`: `READER_FONTS` in the env table.
- `apps/reader/CHANGELOG.md` "Unreleased": fonts, `READER_FONTS`, `--weight-strong` 700, new sample book.

## 9. Risks and edge cases

- **Font swap reflow**: fluid layouts, scroll anchored per block; accepted
  by design.
- **Mixed text**: one family covers both scripts, so no per-glyph family
  switch inside a Hebrew/English line; bidi controls U+200E/200F are in the
  Hebrew subset (and default-ignorable anyway).
- **Google mode offline/blocked**: stylesheet fails, the roles stylesheet
  still loads from self, names don't resolve (or resolve to a locally
  installed Noto), fallback stack renders. No console noise beyond the
  browser's network error.
- **Stale CSS after an image upgrade**: the CSS path carries a content hash;
  `index.html` is `no-cache`.
- **Duplicate faces**: in `google` mode the bundled faces are not declared,
  so Google's and ours never compete.
- **Tool drift**: fonttools output can change across versions; the version
  is pinned, and the committed hashes, not the tool, are the source of truth.
- **Malicious font files**: committed files are reviewed by provenance
  (pinned commit and SHA-256 of the source; reproducible outputs). Browsers
  sanitise web fonts (OTS) before use.
- **#177**: runtime faces will be user-controlled data reaching the CSS
  renderer; the validators here are written for that case and tested with
  injection attempts now.

## 10. Security-sensitive areas

Security-sensitive: yes

- **CSP change** (`server/headers.ts`): `style-src`/`font-src` widen by two
  third-party origins in `google` mode; default must stay byte-identical;
  Trusted Types unchanged.
- **New env input** `READER_FONTS` (`src/config/schema.ts`, `known-vars.ts`):
  strict choice, `Config error` otherwise, value shown via the existing
  `shown()` escaping.
- **Rendering data into served HTML and CSS** (`server/fonts.ts`,
  `server/html.ts`): family names, ranges and paths go into a stylesheet and
  `<link>` attributes; strict allow-list validation, attribute escaping,
  server-built paths. This is the surface #177 will feed with mounted data.
- **New served routes** (font CSS, WOFF2, licence texts) through the
  in-memory map only (no file system access per request).
- **Third-party binary assets and a toolchain** (supply chain): font files
  pinned by commit and SHA-256, tool image pinned by digest, Python packages
  pinned by hash, run offline. No new npm dependency.
- **Privacy (PII)**: `google` mode sends readers' IP and user agent to
  Google; opt-in only, documented.

## 11. Implementer model

Implementer model: opus
Reason: security-sensitive (CSP per mode, data rendered into HTML/CSS),
an ADR to record, about 25 files across build, server, CSS and e2e, plus a
binary-asset pipeline with a hand-written WOFF2 cmap reader.

## 12. Test plan

| AC | Test |
|---|---|
| Licences recorded | `fonts-assets`: every family has `OFL.txt` containing "SIL OPEN FONT LICENSE Version 1.1" and its SHA-256 matches the manifest; `server-run`: `/fonts/<slug>/OFL.txt` served as `text/plain`; build-output: licences in `dist/fonts/` |
| Hebrew + Latin, niqqud, cantillation | `fonts-assets`: cmap of every `hebrew` file covers U+05B0-05C7 and U+05D0-05EA, GPOS present; manifest `cantillation: true` matches cmap U+0591-05AF; every `latin` file covers U+0020-007E, U+00AB, U+00BB, U+201C-201E; every non-ASCII code point of `src/i18n/en.ts`/`he.ts` is in some subset |
| Self-hosted, no third-party request | `server-run` in `self`: every `url(...)`/`href`/`src` in the served HTML and CSS is a same-origin path; no bundle asset contains `googleapis`/`gstatic`; e2e `fonts.spec` `self`: route guard records any non-loopback request, expects none |
| Offline in default mode | e2e: context routes abort every non-loopback request; fonts load (`document.fonts.check('16px "Noto Serif Hebrew"', 'שָׁלוֹם')` true after `document.fonts.ready`) |
| `READER_FONTS` + invalid handling | `config.test`/`config-cases`: unset → `self`; each value; `SELF`, `bundled`, empty-trimmed → as per `parseChoice`; invalid → `Config error`; `unknown-vars`: `READER_FONT` suggests `READER_FONTS`; startup-errors doc test |
| Google mode CSP exactly | `headers` unit: `google` differs from `self` only in the two directives, with exactly the two origins; e2e `google` with `page.route` fulfilling `fonts.googleapis.com` (fixture CSS) and `fonts.gstatic.com` (a committed WOFF2): font loads, zero CSP/TT violations |
| Self CSP unchanged, TT both modes | `headers` unit: `self` and `system` equal today's string (literal); existing `trusted-types.spec` passes; `fonts.spec` runs under the TT guard in all modes |
| `font-display`, subset, size documented | `fonts-server`: every rendered face has `font-display: swap` and a `unicode-range`; `fonts-assets`: total ≤ 307,200 bytes, no unlisted file; README states the measured total |
| Fallback, no layout break | e2e: `self` with the WOFF2 routes aborted and `google` with Google aborted: page renders, `.block` boxes non-zero, no horizontal overflow, computed family list ends in the fallback stack; `system`: no font link, CSP unchanged |
| RTL/LTR/mixed in `en` and `he` | e2e `fonts.spec`: `samples/pointed-he` and `samples/mixed-en-he` with `READER_UI_LANG=en` and `he`; existing direction tests pass; manual niqqud check at 100% and 200% (design 5.3) noted in STATE |
| ADR 0034 + conventions | chunk 1; `pnpm lint` link check |
| Open source list | `fonts-server`: `renderFontCss` accepts an appended face list; validators reject `}`, `;`, quotes, newlines, `url(`, absolute paths, bad ranges, weights out of range |
| Docs and changelog | chunk 10; `readme.node.test` keeps the env table equal to `KNOWN_READER_VARIABLES` |
| Existing tests pass | `pnpm -r test`, `typecheck`, `lint`, `build`, `test:e2e` |

## 13. Implementation chunks

1. `docs(adr): accept 0034 reader web fonts and delivery modes` (ADR status,
   ADR 0002 status note, `docs/conventions.md`)
2. `build(reader): add a pinned, reproducible font subsetting tool`
   (`tools/fonts/*`, `src/fonts/manifest.ts`)
3. `feat(reader): add subset noto hebrew fonts and their ofl licences`
   (`fonts/`, generated by the tool)
4. `test(reader): check font integrity, size budget and mark coverage`
   (`fonts-assets`, `helpers/woff2-cmap.ts`)
5. `feat(reader): emit font files, licences and font index at build`
   (`plugins/fonts.ts`, `vite.config.ts`, `static-files.ts`, build-output test)
6. `feat(reader): add the READER_FONTS setting` (schema, known vars, config tests)
7. `feat(reader): serve the font stylesheet and links per font mode`
   (`server/fonts.ts`, `html.ts`, `run.ts`, `headers.ts`, `index.html`, dev/preview, server tests)
8. `feat(reader): use web font roles for ui and reading text`
   (`tokens.css`, `global.css`, `ReadingScreen.module.css`)
9. `test(reader): add a pointed hebrew sample and font e2e checks`
   (`content/samples/pointed-he.json`, `e2e/fonts.spec.ts`, helpers, sample lists)
10. `build(reader): label the image licences with ofl-1.1` (`Dockerfile`)
11. `feat(compose): pass READER_FONTS to the production reader`
12. `docs(reader): document fonts, READER_FONTS, csp per mode and licences`
    (READMEs, `startup-errors.md`, `production.md`, CHANGELOG)
