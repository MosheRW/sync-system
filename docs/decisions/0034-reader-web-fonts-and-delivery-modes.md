# 0034. Reader web fonts and their delivery modes

- Status: Accepted (Gate 2, 2026-12-07: user chose the recommended options
  1a, 2a, 3a, 4a, 5a with pairing A, kept `system` and the Google-mode
  `preconnect`)
- Date: 2026-12-07
- Issue: #176
- Supersedes: the fonts part (D5, option a) of
  [ADR 0002](0002-styling-and-design-tokens.md); the rest of 0002 stands.

## Context

The reader renders everything in the system UI stack (ADR 0002 D5). The user
wants free fonts covering Hebrew and Latin (#176), with these Gate 1 rules:
regular (400) and bold (700) only, no italic; about 300 KB for all bundled
files; niqqud (U+05B0-U+05C7) required, cantillation (U+0591-U+05AF)
optional; SIL OFL; **self-hosted by default**, Google Fonts opt-in through a
`READER_*` variable. The user picked **pairing A** (design.md section 4.3):
Noto Serif Hebrew for book text, Noto Sans Hebrew for the UI.

Forces:

- The CSP (ADR 0006, #21) is `style-src 'self'; font-src 'self'`, no inline
  style, Trusted Types with no policy (`trusted-types 'none'`). The default
  mode must leave that string byte-identical.
- Config is runtime: the server validates the env at startup and injects a
  public config into `index.html` (ADR 0005). Operators run the published
  image (ADR 0023) and must not rebuild it to switch fonts.
- Unknown or invalid `READER_*` values are a `Config error` at startup
  (ADR 0015).
- The follow-up #177 (stacked on this branch) loads extra woff2 fonts from a
  host bind mount at container start. The font list must not be closed.
- Switching pairing must be cheap: one manifest plus the font files.

## Options

### 1. Delivery mechanism

- **a. Server-rendered `<link>` tags plus a startup-rendered stylesheet
  (recommended).** The build ships the font files and a font index; the
  server, at startup, renders one same-origin stylesheet (`@font-face` rules
  and the font role variables) from a validated list of faces, and puts the
  `<link>` tags for the selected mode into `index.html` (a second
  placeholder, like the config block of ADR 0005). No script touches the DOM,
  so Trusted Types are not involved; works before any JS runs; the face list
  is data the server owns, so #177 appends runtime faces to the same list.
- b. `@font-face` in the Vite CSS bundle, Google mode added by JS at runtime.
  The bundled faces would also be active in Google mode (two declarations of
  each family), and a script-inserted `<link>` is more code on the boot path.
  The list is fixed at build time, so #177 needs a second mechanism.
- c. Build-time mode (`VITE_*` variable, two images). Contradicts ADR 0005
  and the "one setting, restart" story.

### 2. Getting the font files

- **a. Committed pre-subset WOFF2 files, made by a pinned, reproducible tool
  that runs outside the build (recommended).** Sources are the Google Fonts
  repository files at a pinned commit, each checked by SHA-256; a small
  Docker image (Python base pinned by digest, `fonttools` and `brotli` pinned
  by version **and** hash with `pip --require-hashes`, run with
  `--network none`) instances the variable font at 400 and 700 and subsets
  it. The outputs and their SHA-256 sums are committed with the manifest. The
  build, CI and the image need no network and no new dependency; anyone can
  re-run the tool and compare hashes.
- b. `@fontsource/*` npm packages. Easy, Google's exact subsets, but a new
  third-party publisher in the dependency graph for binary files we can pin
  just as well ourselves, and no control over ranges.
- c. Download from Google Fonts during the build. Needs network in the build,
  responses differ by user agent: not reproducible.

### 3. Static instances or one variable font per family

- **a. Static 400 and 700 instances (recommended).** Exactly the two weights
  the design asks for; measured estimate for pairing A, Hebrew + Latin files
  of both families and weights: about 85 KB in total (well under 300 KB).
- b. A variable subset limited to `wght 400-700`. One file per subset, but
  allows weights nobody designed for, and is not smaller at two weights.

### 4. Setting name and values

- **a. `READER_FONTS=self|google|system`, default `self` (recommended).**
  `self` matches the CSP keyword, `system` is today's look (no web font at
  all), an escape hatch at no cost.
- b. `READER_FONT_SOURCE=bundled|google`. Longer, no escape hatch.

### 5. Licence texts

- **a. Shipped in the repo, in the image and served (recommended)** at
  `/fonts/<slug>/OFL.txt`, and named in a comment at the top of the served
  stylesheet. OFL 1.1 requires the licence to accompany redistributed font
  software; serving the font to browsers is redistribution.
- b. Repo and docs only. Cheaper, but the image would carry fonts without
  their licence.

## Decision

1a, 2a, 3a, 4a, 5a, with pairing A.

**Fonts.** `Noto Serif Hebrew` (reading text, `--font-reading`) and
`Noto Sans Hebrew` (UI, `--font-ui`), SIL OFL 1.1, no Reserved Font Name.
Source: `google/fonts` commit `4662aa00aa3cbe69de11428b65ead922c2ab9683`
(2026-12-04), `ofl/notoserifhebrew/NotoSerifHebrew[wdth,wght].ttf`
(SHA-256 `93caef921360788dc3b0e32136bb26f16bc57717ec482d48fc7fd43820617165`)
and `ofl/notosanshebrew/NotoSansHebrew[wdth,wght].ttf`
(SHA-256 `7ef36a2c3593758cdb622e1bdef4f84523e92fbc3ccc667438dd80ff54c2de88`).
Coverage checked on instanced 400 and 700 files of both families: niqqud
U+05B0-U+05C7 complete, cantillation U+0591-U+05AF complete, GPOS `mark`
and `mkmk` present for `hebr`.

**Font manifest** (`apps/reader/fonts/fonts.json`, the one place a pairing
lives): per family the CSS family name, slug, licence (SPDX, file,
copyright line), source (repository, commit, path, SHA-256), the Google
Fonts family name, the claimed mark coverage (`niqqud`, `cantillation`,
checked against the files by a test), and per face the weight, subset, file, SHA-256 and byte
size; plus the two subset ranges and the role mapping
`{ "ui": ..., "reading": ... }`. The manifest drives the build output, the
self-hosted CSS, the Google URL and the role variables. Switching pairing
changes only the manifest, the font files and their licence texts.

**Faces.** Per family and weight two files, split by `unicode-range`, so a
page downloads only what it uses:

- `hebrew`: U+0591-05C7, U+05D0-05EA, U+05EF-05F4, U+FB1D-FB4F,
  U+200C-200F, U+25CC, U+20AA.
- `latin`: Google's `latin` range (U+0000-00FF, U+0131, U+0152-0153,
  U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2000-206F, U+2074, U+20AC, U+2122,
  U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD).

Every `@font-face` has `font-display: swap`, `font-style: normal`, a single
`url()` to a same-origin hashed path, no `local()`. No preload (the UI
language is picked in the browser, so the server cannot know which subset to
preload; same-origin files from the HTTP cache make the swap short).

**Modes** (`READER_FONTS`, read at startup, never sent to the browser):

| Value            | `<link>` tags in `index.html`                                                                                                                   | CSP                                                                                             |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `self` (default) | `/assets/fonts/fonts-<hash>.css` (faces + roles)                                                                                                | unchanged: `style-src 'self'; font-src 'self'`                                                  |
| `google`         | `https://fonts.googleapis.com/css2?family=...:wght@400;700&...&display=swap`, then `/assets/fonts/fonts-<hash>.css` (roles + any runtime faces) | `style-src 'self' https://fonts.googleapis.com/css2; font-src 'self' https://fonts.gstatic.com` |
| `system`         | none                                                                                                                                            | unchanged                                                                                       |

Only those two directives ever change, only in `google` mode, and only by
these two constant sources. `require-trusted-types-for 'script'` and
`trusted-types 'none'` stay in every mode: a `<link rel="stylesheet">` in the
served HTML is not a Trusted Types sink and no script creates one. The
Google `<link>` carries `referrerpolicy="no-referrer"` (the page already
sends `Referrer-Policy: no-referrer`). No Subresource Integrity is possible
for Google's CSS (it differs per user agent); the CSP limits what it can
pull in to fonts from `fonts.gstatic.com` and nothing else (`img-src`,
`connect-src` and `script-src` don't widen). Any other value of
`READER_FONTS` is a `Config error` (exact, case-sensitive values like
`READER_UI_LANG`); typos of the name are caught by ADR 0015.

**Roles.** `tokens.css` defines `--font-fallback` (today's stack). The
served stylesheet sets `--font-ui` and `--font-reading` on `:root` from the
manifest roles. CSS reads them as `var(--font-ui, var(--font-fallback))`, so
`system` mode and any stylesheet failure fall back to today's rendering with
no ordering dependency on the Vite CSS.

**Open list (for #177).** The server builds one in-memory list of faces at
startup: the bundled faces from `dist/font-index.json`, then any runtime
source (#177: woff2 files from a mounted folder). Every face, bundled or
not, passes the same validators before it is rendered into CSS: family name
`^[A-Za-z0-9][A-Za-z0-9 ]{0,63}$`, weight an integer 1-1000, style
`normal`, `unicode-range` matching a strict `U+hex[-hex]` list, and a URL
path the server builds itself (`/assets/fonts/<slug>-<weight>-<subset>-<hash>.woff2`),
never one taken from a file name. Runtime faces are served from the reader's
origin, so the CSP never changes for them, in any mode. #177 decides how a
mounted family gets its role (for example a `READER_FONT_*` variable) and
which limits apply.

**Size check.** A test sums the committed WOFF2 files in the manifest and
fails above 307,200 bytes (300 KiB). The limit is a constant in the test,
not in the manifest, so a pairing switch cannot raise it silently. The
README states the measured total.

**Licences.** Each family's `OFL.txt` (from the same pinned commit) lives
next to its files in `apps/reader/fonts/<slug>/`, is emitted to
`dist/fonts/<slug>/OFL.txt` and served (`text/plain`, 1 hour cache). The
image's `org.opencontainers.image.licenses` label becomes
`GPL-3.0-only AND OFL-1.1`.

## Consequences

- Easier: consistent Hebrew and Latin rendering on every OS, pointed and
  cantillated text in both faces, one switch for Google delivery, a cheap
  pairing switch, and a face list #177 can extend without touching the CSP.
- Harder: about 85 KB of binary files in the repo and the image, a Python
  tool (in Docker) to regenerate them, and one more startup input
  (`dist/font-index.json`) that must exist (`Startup error` otherwise).
- Google mode sends every reader's IP address and user agent to Google, and
  which subsets a page needs (Hebrew or Latin). The README says so next to
  the setting; the default stays `self`.
- Characters outside the subsets (for example `±`, `½`, which the Noto
  Hebrew Latin part lacks) fall back per character to the system stack:
  readable, slightly inconsistent.
- `--weight-strong` becomes 700 (only 400 and 700 are shipped).
- A later pairing switch is a new ADR (or an amendment at Gate 2), the
  manifest, the files and their licences; the size and coverage tests guard
  it.

## Amendment (#180, 2026-12-07)

In `google` mode `style-src` is now `'self' https://fonts.googleapis.com/css2`
instead of the whole `https://fonts.googleapis.com` origin (security review
of #176, L3/A1). Under CSP Level 3 a source path that doesn't end in `/`
matches only that exact path (the query is ignored), so the stylesheet
`/css2?family=...&display=swap` still loads and no other path on the host
can; after a redirect only scheme, host and port are checked, so nothing
loads that the origin-only source would have blocked. The Google stylesheet
holds only `@font-face` rules with `fonts.gstatic.com` URLs (`font-src`,
unchanged). The server builds the `<link>` URL and the CSP source from one
constant. The decision (modes, origins, the other directives, `self` and
`system` byte-identical) is otherwise unchanged.
