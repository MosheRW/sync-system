# Architecture: #177 reader books and fonts from a host-mounted folder

Spec: [`spec.md`](spec.md). ADR:
[0035](../../decisions/0035-reader-host-mounted-books-and-fonts.md)
(Proposed). Stacked on #176 (branch `feat/176-reader-fonts`, PR #178):
this plan builds on ADR 0034 and on the #176 security controls C1-C15
([`../176/security.md`](../176/security.md)) **as #176 finally lands**. If
#176 changes at its Gate 2 or in review (names of `server/fonts.ts`
functions, the face shape, the placeholder), #177 follows it; the engineer
records any such adjustment under "Deviations from plan" in `STATE.md`.

No designer phase: no new UI (the library and reading screens are reused as
they are).

## 1. Repo layout

- Layout: `monorepo` (pnpm workspace; `git submodule status` is empty).
- Touched package: `apps/reader` (`@mosherw/sync-system-reader`). Checks:
  `pnpm --filter @mosherw/sync-system-reader typecheck`, `test`, `build`,
  then `test:e2e`; root `pnpm lint` and `pnpm typecheck`.
- Also touched: `compose.yaml`, `compose.production.yaml`,
  `deploy/production/production.env.example`, `docs/production.md`,
  `docs/startup-errors.md`, `docs/conventions.md`, ADR 0005 status note,
  and `apps/sync-server/test/production-compose.test.ts` (it pins the
  production reader's environment).
- No other repo needs a change.

## 2. Gate 1 decisions (user)

1. Default merge mode: `add`.
2. Layout: one mount `/resources` with `books/` and `fonts/` subfolders.
3. `add`-mode ID collision: mounted overrides bundled, with a log line.
4. Host changes picked up on container restart only (no live reload).
5. Limits: 5 MiB per book (same as `?src`), max 500 books; 2 MiB per font,
   max 20 fonts.
6. Fonts: WOFF2 only; display name from the file name.
7. Rejected files: server log plus a count on the existing health output.
8. Library index: built by the server at startup, served at runtime, merged
   with the build-time index.

## 3. Decisions

**Gate 2 (user, 2026-12-07):** ADR 0035 accepted with A1, B1, C1, D1, E1
and **F2** (refuse every symlink, as security recommended), not F1 as
proposed below. Q2-Q5 and Q7-Q9 as recommended; Q3 totals 64 MiB / 16 MiB
conditional on the S4 memory smoke (< ~200 MiB peak RSS, else 32 MiB
books). Security controls S1-S11 ([`security.md`](security.md)) are part of
the plan; with them the mounted paths use 32 hex characters of SHA-256
(L2), not 16, and the caps are read budgets (S3). Where the text below
says F1, `realpath` per entry or `<sha256:16>`, ADR 0035 as accepted wins.

- **ADR 0035 (Proposed)**, reader books and fonts from a host-mounted folder.
  Recommended: A1 merged index injected into `index.html`; B1 validated
  bytes in memory, served at `/assets/books/<sha256:16>.json`; C1
  `READER_RESOURCES_DIR` (image default `/resources`) and
  `READER_RESOURCES_MODE=add|replace` (default `add`); D1 role settings
  `READER_FONT_UI` / `READER_FONT_READING` plus override by family name; E1
  `Resources:` log lines plus counts on `/health`; F1 symlinks only when
  their real path stays inside the folder. Security controls R1-R12 in the
  ADR.
- Proposed values not fixed at Gate 1 (Gate 2 questions, section 13): total
  caps (books 64 MiB, fonts 16 MiB), the font file name convention, the
  role settings, `/health` shape, symlink rule, `replace` with a missing
  folder.

## 4. Approach

### 4.1 Startup sequence (`server/run.ts`)

Today: read `library-index.json` → parse config → render HTML → listen.
#176 adds: read `font-index.json` → build faces → render CSS and links.
#177 inserts the resource load between the bundled indexes and the config:

1. Read `dist/library-index.json` (bundled entries) and, from #176,
   `dist/font-index.json`.
2. `parseResourceSettings(env)` (new, in `src/config/schema.ts`): the
   four new variables, collected as `Config error` problems. A bad value
   stops here with all problems listed (the full `parseReaderConfig` also
   re-checks them so the list is complete).
3. `loadResources(settings, io)` (new, `server/resources/load.ts`): if the
   folder is unset or missing, returns "none" (and a `Startup error` only
   for `replace`). Else scans, validates and returns
   `{ books: MountedBook[], fonts: MountedFace[], rejected, overrides, logs }`.
4. `mergeLibrary(bundled, mounted, mode)` → merged entries and IDs.
5. `parseReaderConfig(env, mergedIds, { mounted: boolean })`: unchanged
   rules; with a mounted folder the `READER_BOOK` miss reads
   `is not a bundled or mounted book` and the empty-library rule reads
   `READER_LIBRARY is on but the library is empty (...)`. Without a mount the
   existing texts stay byte-identical (existing tests unchanged).
6. Fonts (#176 `server/fonts.ts`): bundled faces, then mounted faces
   (in `self`/`google`), with by-name replacement; roles from
   `READER_FONT_UI`/`READER_FONT_READING` or the manifest; every face and
   role through #176's C1/C3/C4 validators. An unknown role family is a
   `Config error`.
7. Files map: `loadStaticFiles(dist)` plus mounted books at
   `/assets/books/<hash16>.json` and mounted fonts at
   `/assets/fonts/mounted-<weight>-<hash16>.woff2`, plus #176's CSS. Key
   clash (should be impossible) is a `Startup error`.
8. `renderIndexHtml(template, config, fontLinks, libraryBlock)`: three
   placeholders located in the original template, each exactly once, spliced
   with `slice` (#176 C6, extended to the third).
9. `createHandler({..., health: { resources } })`: `/health` body built once.
10. Log lines (stderr), then listen; stdout keeps its one line.

### 4.2 Scanner (`server/resources/scan.ts`)

Generic, reused for both subfolders: given the root real path, a subfolder
name, a depth (books 2, fonts 1), a name pattern, an extension, per-file /
count / total caps and an entries cap, returns accepted
`{ rel, bytes }` and rejected `{ rel, reason }`. Implements R3-R6 and R8 of
ADR 0035: sorted `readdir` (`withFileTypes`), dotfiles skipped silently,
`realpath` containment, `open` with `O_NOFOLLOW | O_NONBLOCK` (0 where
undefined), `fstat` (`isFile`, `dev`/`ino` match, size), bounded read.
Pure apart from `node:fs`; takes an injectable `fs` subset for tests of
races (`dev`/`ino` mismatch) and errors (`EACCES`).

### 4.3 Books (`server/resources/books.ts`)

For each accepted file: UTF-8 decode with `fatal: true` (reject otherwise),
`parseContentText` (same function as the build plugin and the browser), path
must equal `<contentId>.json`, entry built like `buildLibraryIndex` does
(`documentDir`, `title`, `lang`). Share the entry-building code with
`plugins/library.ts` by moving it to `src/library/entry.ts` (so both paths
are the same code, AC "same validation as build time"). `hash16` =
first 16 hex of SHA-256 of the bytes. Merge per mode; one `overrides` item
per collision.

### 4.4 Fonts (`server/resources/fonts.ts`)

File name pattern `^([A-Za-z0-9][A-Za-z0-9_ ]{0,63}?)(?:-([1-9]00))?\.woff2$`,
`_` → space, then the C1 family regex and "no double or trailing space";
weight default 400. WOFF2 sniff (R7). Face `{ family, weight, style:
'normal', unicodeRange: 'U+0-10FFFF', path }` with the server-built path;
then #176's `validateFace`. Duplicate (family, weight) or identical path:
rejected. Never reads any other file from `fonts/` (R10: no licence text
from the mount).

### 4.5 Runtime library block (`src/library/runtime-index.ts`, shared)

zod strict schema, used by the server to build and by the client to parse:

```ts
{ v: 1, mode: 'add' | 'replace',
  entries: Array<{ contentId: ContentId, title?: string (<=200), lang?: string (<=35),
                   dir: 'ltr' | 'rtl', file?: /^[0-9a-f]{16}$/ }> (<= 500 + bundled count, cap 2000) }
```

Serialised with the same escaping as the config block (`serialiseConfig`'s
`UNSAFE_IN_SCRIPT` rule, reused). Rendered only when a folder was loaded;
otherwise the placeholder is replaced by an empty string.

### 4.6 Client (`src/library/library-source.ts`, `src/main.tsx`)

`readLibrarySource(document, virtualEntries, virtualLoaders, config)`:
- no `#reader-library` element: today's `entries`/`loaders` (unchanged path);
- element present and valid: entries from the block; loaders: bundled IDs
  from `virtualLoaders` (an entry without `file` whose ID is not in the
  virtual module makes the block invalid), mounted IDs a loader that calls
  `fetchText(new URL('/assets/books/' + file + '.json', location.origin),
  { timeoutMs: config.fetchTimeoutSeconds * 1000, maxBytes: 5_242_880 })`
  and throws on failure (the loader maps it to `network`, retryable);
- element present but invalid: the existing "app is not set up" screen
  (`configIssue: 'config'`), same as an invalid config block.
`boot()` gets the merged IDs. `ContentSource` stays `{ kind: 'bundled' }`
for both (it means "from the library"); `loader.ts` is unchanged.

### 4.7 `/health`

`HandlerOptions` gains `resources?: ResourceCounts`. Body without a mounted
folder: byte-identical to today. With one:
`{"status":"ok","version":"X.Y.Z","resources":{"mode":"add","books":{"loaded":3,"rejected":1},"fonts":{"loaded":2,"rejected":0}}}`.
Built once from integers and the enum, never from a request or a file name.

### 4.8 Dev and preview

`pnpm dev` and `vite preview` don't read a mounted folder (the plugin keeps
the virtual module only); README says so. e2e uses the real server.

### Alternatives rejected

- Index served by a boot-time fetch, files read per request, books inlined
  in HTML, two mount points, a font picker, never following symlinks: see
  ADR 0035 options.
- File-name-derived URL paths for fonts: #176 A4 forbids file names in URLs;
  paths carry only weight and content hash.
- Making the caps env settings: more knobs and more ways to exceed the
  memory limit; constants are enough for Gate 1's numbers.

## 5. Files

Create:

- `docs/decisions/0035-reader-host-mounted-books-and-fonts.md` (this plan)
- `apps/reader/server/resources/limits.ts`: caps (ADR 0035 table) and patterns
- `apps/reader/server/resources/scan.ts`: safe folder scanner (R3-R6, R8)
- `apps/reader/server/resources/books.ts`: book validation and merge
- `apps/reader/server/resources/fonts.ts`: font name parsing, WOFF2 sniff, faces
- `apps/reader/server/resources/load.ts`: orchestration, log lines, counts
- `apps/reader/src/library/entry.ts`: entry building shared by plugin and server
- `apps/reader/src/library/runtime-index.ts`: zod schema and serialiser of the injected block
- `apps/reader/src/library/library-source.ts`: client choice of entries and loaders
- `apps/reader/test/resources-scan.node.test.ts`
- `apps/reader/test/resources-books.node.test.ts`
- `apps/reader/test/resources-fonts.node.test.ts`
- `apps/reader/test/resources-run.node.test.ts`: `run()` with a temp folder (HTML, files, health, CSP, logs, read-only)
- `apps/reader/test/library-source.test.ts`: client block parsing and loaders
- `apps/reader/test/helpers/resources-fixture.ts`: builds temp `/resources` trees (books, fonts, symlinks, FIFO)
- `apps/reader/e2e/mounted-resources.spec.ts`
- `apps/reader/tools/smoke/mounted-resources.sh`: container smoke (section 10)
- `apps/reader/tools/smoke/fixture/`: a small `books/` and `fonts/` tree for the smoke (one v1, one v2, one invalid book, one font copied from #176's committed WOFF2)

Modify:

- `apps/reader/src/config/schema.ts`: `RESOURCE_MODES`, `parseResourceSettings`, `ReaderConfig.resources` and `.fontRoles` (server only), `parseReaderConfig` option `mounted`
- `apps/reader/src/config/known-vars.ts`: the four variables
- `apps/reader/server/run.ts`: sequence of 4.1, new `STARTUP_MESSAGES` (`resourcesDir`, `resourcesReplaceMissing`, `fileClash`)
- `apps/reader/server/html.ts`: third placeholder `<!--reader-library-->`, splice of three
- `apps/reader/server/handler.ts`: optional `resources` in the `/health` body
- `apps/reader/server/fonts.ts` (#176): accept runtime faces, by-name replacement, role overrides, constant mounted-licence line, Google family filtering
- `apps/reader/plugins/library.ts`: use `src/library/entry.ts`; dev/preview render the third placeholder empty
- `apps/reader/index.html`: `<!--reader-library-->` placeholder
- `apps/reader/src/main.tsx`, `src/app/boot.ts` (merged IDs, library issue)
- `apps/reader/tsconfig.server.json`: include `src/library/*` as needed
- `apps/reader/Dockerfile`: `ENV READER_RESOURCES_DIR=/resources`
- Tests: `config-cases.ts`, `config.test.ts`, `unknown-vars.node.test.ts`, `server-html.node.test.ts`, `server-handler.node.test.ts`, `library-plugin.node.test.ts`, `readme.node.test.ts`, `startup-errors-doc` test, `apps/sync-server/test/production-compose.test.ts`
- `apps/reader/e2e/helpers/servers.ts`: pass `READER_RESOURCES_DIR` (via #176's extra-env support)
- `compose.yaml`, `compose.production.yaml`, `deploy/production/production.env.example`
- Docs: section 9

## 6. Data model

No database. No content schema change (ADR 0004/0028 unchanged). New
server-only config fields; new injected JSON block (4.5).

## 7. Contracts

### Env

| Variable | Values | Default | Invalid |
|---|---|---|---|
| `READER_RESOURCES_DIR` | absolute path | unset; image `/resources` | `Config error: READER_RESOURCES_DIR "<v>" must be an absolute path` |
| `READER_RESOURCES_MODE` | `add` \| `replace` | `add` | `Config error: READER_RESOURCES_MODE "<v>" must be one of: add, replace` |
| `READER_FONT_UI` | family name | manifest `roles.ui` | `Config error: READER_FONT_UI "<v>" must be a font family name (letters, digits, spaces)`; after loading: `... is not a bundled or mounted font family` |
| `READER_FONT_READING` | family name | manifest `roles.reading` | same |

`Startup error` texts (fixed, no file data): `READER_RESOURCES_DIR is not a
readable folder (check the mount and that uid 1000 can read it)`,
`READER_RESOURCES_MODE is replace but READER_RESOURCES_DIR does not exist`,
`READER_RESOURCES_DIR books/ or fonts/ is not a readable folder`.

### Folder

`books/<namespace>/<slug>.json` (v1 or v2 content; path = content ID);
`fonts/<Family Name>-<weight>.woff2` (`_` allowed for spaces; weight
`100`-`900` in hundreds; no suffix = 400).

### HTTP (additions, all through the existing handler and headers)

| Path | When | Type | Cache |
|---|---|---|---|
| `/assets/books/<sha256:16>.json` | mounted book | `application/json; charset=utf-8` | immutable |
| `/assets/fonts/mounted-<w>-<sha256:16>.woff2` | mounted font, mode `self`/`google` | `font/woff2` | immutable |
| `/health` | folder mounted | `application/json`, adds `resources` | `no-store` |

### `index.html`

`<script type="application/json" id="reader-library">{"v":1,...}</script>`
in place of `<!--reader-library-->` (only with a folder; schema 4.5).

### Log lines (stderr)

`Resources: <rel> skipped: <reason>`, `Resources: <rel> replaces the
bundled book <id>`, `Resources: <rel> replaces the bundled font family
<family>`, `Resources: READER_FONTS=system, <n> mounted fonts not used`,
`Resources: <a> of <b> books and <c> of <d> fonts loaded from <dir> (mode
<mode>)`. Reasons: `not valid JSON or not UTF-8`, content errors via
`describeContentError`, `path must be <id>.json`, `larger than <n> bytes`,
`limit reached (<n> files)`, `limit reached (<n> bytes in total)`,
`outside the folder`, `not a regular file`, `cannot be read`,
`not a .json file`, `name not allowed`, `not a WOFF2 file`,
`duplicate font <family> <weight>`.

### CSP

Byte-identical to ADR 0034's output for the same `READER_FONTS` mode, with
or without a mounted folder.

## 8. Docker impact

- `apps/reader/Dockerfile`: `ENV READER_RESOURCES_DIR=/resources` in the
  runtime stage (no directory created; `USER node` unchanged).
- `compose.yaml`: commented example
  `volumes: - ./my-resources:/resources:ro` and `READER_RESOURCES_MODE`.
- `compose.production.yaml`: pass `READER_RESOURCES_MODE`,
  `READER_FONT_UI`, `READER_FONT_READING` (`${VAR:-}`), commented volume
  example; `read_only: true` stays (the mount is `:ro`). `docker compose
  config` must pass for both files.
- `deploy/production/production.env.example`: the three variables, empty.

## 9. Docs impact

- `docs/decisions/0035-...md` → Accepted (chunk 1); ADR 0005 status line
  "D extended by 0035"; `docs/conventions.md`: "Host-mounted resources" row,
  the rule "no request reaches the mount; mounted data passes the build-time
  validators", next free ADR number.
- `apps/reader/README.md`: env table rows (test keeps it equal to
  `KNOWN_READER_VARIABLES`); section "Your own books and fonts": layout,
  modes, collisions, font names and roles per `READER_FONTS` mode, limits,
  restart to reload, `/health` counts, log lines, `docker run -v
  "$PWD/my-resources:/resources:ro"` and compose `./my-resources:/resources:ro`
  examples, permissions for `USER node` (`chmod -R a+rX my-resources` or
  `chown -R 1000:1000`), symlink rule, fonts licensing is the operator's,
  dev/preview don't read the folder, fingerprint note for overrides.
- `docs/production.md`: variables and the volume example.
- `docs/startup-errors.md`: new config and startup errors.
- `apps/reader/CHANGELOG.md` "Unreleased".

## 10. Risks and edge cases

- **Memory**: up to 64 + 16 MiB held plus transient parse memory under a
  256 MiB limit; files are parsed one at a time and the parsed document is
  dropped (only bytes kept). The e2e/run tests include a near-cap total.
- **HTML size**: the injected block grows with the library (500 mounted
  entries with long titles: about 250 KB worst case). Accepted; typical
  libraries are small.
- **TOCTOU**: a host process swapping files during the scan; mitigated by
  `O_NOFOLLOW`, `fstat` on the descriptor, `dev`/`ino` match and bounded
  reads; the mount is read-only and host-owned.
- **Windows dev**: `O_NOFOLLOW`/`O_NONBLOCK` are undefined (0); symlink and
  FIFO tests `skipIf(process.platform === 'win32')`; the container smoke
  covers them on Linux.
- **Override fingerprints** differ from other deployments (ADR 0035).
- **`replace` with zero valid books** and the library on: the existing
  empty-library `Config error` (adapted wording) stops the server; with
  `READER_LIBRARY=off` and `?src` only, it is allowed.
- **#176 not final**: function names in `server/fonts.ts` follow #176.

## 11. Security-sensitive areas

Security-sensitive: yes

- **New untrusted input** (host-mounted files) read by the server:
  `server/resources/*` (traversal, symlink escape, FIFOs, size/count/total
  caps, read-only, startup-only; ADR 0035 R1-R12).
- **Untrusted data rendered into served HTML** (`#reader-library` block,
  `server/html.ts`, `src/library/runtime-index.ts`): escaping as ADR 0005 E1,
  strict schema on both sides, three-placeholder splice (#176 C6).
- **Untrusted data rendered into served CSS** (`server/fonts.ts`): mounted
  family names and roles through #176 C1-C4; URL paths server-built and
  present in the served map (#176 M2/C3); no mounted free text in the
  licence comment (#176 M1/C2, ADR 0035 R10); file names never in URLs or
  CSS (#176 A4).
- **New env inputs** (`src/config/schema.ts`, `known-vars.ts`).
- **New served routes** (`/assets/books/*`, mounted fonts) via the
  in-memory map only (#176 C12).
- **Public `/health` change** (counts only, no names).
- **CSP unchanged** in all three font modes (#176 C8), asserted by tests.
- **Container**: `USER node`, `:ro` mount, `read_only` root FS kept.
- No new dependency.

Mapping of #176's A4 (limits #177 needs for mounted fonts): size cap per
file (2 MiB) and total (16 MiB), count cap (20), `wOF2` magic, no symlink
escape (R4), file names never in URLs/CSS (R9), loaded once into the map
(R1/R2), same validators C1-C4 (R9), mounted metadata never read (R10).

## 12. Implementer model

Implementer model: opus
Reason: security-sensitive (untrusted files from the host into HTML, CSS
and served bytes, file-system containment), an ADR, about 30 files across
server, client, Docker, compose and e2e, and it builds on #176 code that
is not merged yet.

## 13. Gate 2 questions

1. ADR 0035 as a whole (A1, B1, C1, D1, E1, F1).
2. "Selectable like bundled fonts" = `READER_FONT_UI` / `READER_FONT_READING`
   plus replace-by-family-name (D1)? Alternatives: name override only (D2),
   or a reader-facing font picker as a separate issue (D3).
3. Total caps (spec needs totals; Gate 1 gave per-file and count): books
   64 MiB, fonts 16 MiB?
4. Font file names `Family Name-700.woff2` (`_` for spaces, no suffix =
   400, weights 100-900)?
5. `/health` adds a `resources` object (counts only) only when a folder is
   mounted?
6. Symlinks inside the folder followed (F1) or all symlinks refused (F2)?
7. `replace` with a missing folder is a `Startup error` (recommended), not
   "empty library"?
8. In `READER_FONTS=system`, mounted fonts are ignored and role settings
   only warn?
9. `pnpm dev` / `vite preview` don't read the folder (production server
   only)?

## 14. Test plan

| AC | Test |
|---|---|
| Unset / absent / empty folder behaves as before | existing suites unchanged; `resources-run`: unset, missing dir, empty dir → HTML without `#reader-library`, `/health` body byte-identical, same files map, same CSP |
| Valid v1 and v2 books appear | `resources-books`: v1 and v2 fixtures accepted, entries equal to what `buildLibraryIndex` makes for the same file; `resources-run`: block lists them, `/assets/books/<h>.json` serves the exact bytes; e2e: library lists a mounted book, opening it renders and shows the fingerprint path working (no error screen) |
| Merge mode setting and default | `config.test`/`config-cases`: unset → `add`, `replace`, invalid → `Config error`; `unknown-vars`: `READER_RESOURCE_MODE` suggests the right name |
| `add` collision overrides and logs | `resources-books` + `resources-run`: same ID bundled and mounted → one entry with `file`, stderr `replaces the bundled book`; e2e opens it and sees mounted text |
| `replace` lists only mounted | `resources-run`: block has no bundled entries, `?book=<bundled>` route → not found (client unit `library-source` + `resolve-entry`); missing folder → `Startup error` |
| Runtime validation, invalid skipped and reported | `resources-books`: invalid JSON, non-UTF-8, schema error, unsupported version, path mismatch, oversized (5 MiB + 1), non-.json → each skipped with its reason; server starts; counts on `/health` |
| Path traversal | `resources-scan`: names with `..`, `%2e%2e`, backslashes, absolute-looking names, uppercase → `name not allowed` / path mismatch; no URL maps to the mount: `GET /assets/books/../../etc/passwd`, encoded variants, `/resources/...` → 404 (`server-handler`) |
| Symlinks out of the folder | `resources-scan` (POSIX): file symlink to `/etc/hostname`, dir symlink to a sibling temp dir, symlink to root's parent → `outside the folder`; inside symlink accepted; FIFO → `not a regular file` and the scan does not hang (timeout guard); container smoke repeats them |
| Per-file / count / total limits | `resources-scan`: 501 books → 500 loaded, 1 `limit reached`; 21 fonts; total caps with sparse files (`truncate`) so tests stay fast; per-file +1 byte; entries cap |
| Read-only, never writes, `USER node` | `resources-run`: scan on a `chmod -R a-w` tree (POSIX) and a spy `fs` asserting no write calls; container smoke runs `--read-only --user node` with `:ro` |
| Mounted fonts registered, served, selectable | `resources-fonts`: name parsing table, WOFF2 sniff, duplicates, path pattern; `fonts-server` (#176) with runtime faces: `@font-face` present in `self` and `google`, absent in `system`; role settings → `:root` variables; by-name replacement drops bundled faces and the Google family; e2e: `READER_FONT_READING=<mounted>` → `document.fonts.check` true and `.block` computed family starts with it |
| Injection through mounted data | `resources-fonts`/`fonts-server`: file names with `'`, `"`, `}`, `;`, `*/`, `<`, newline, `url(`, `\` → rejected before rendering; role values with the same → `Config error`; `server-html`: a title containing `</script><script>` and U+2028 in a mounted book is escaped in the block; three placeholders with `$&` and placeholder text in values render literally |
| CSP unchanged | `resources-run`: with a mounted folder, CSP equals the literal string for each `READER_FONTS` mode (#176 constants); e2e runs under the Trusted Types/CSP violation guard |
| Restart-only reload | `resources-run`: start, change a file in the folder, requests still return the original bytes and index; a second `run()` picks up the change; README states it |
| Health output | `server-handler`: with and without `resources`; never contains a file name |
| Docs and compose | `readme.node.test` (env table), startup-errors doc test, `production-compose.test` (new pass-through vars), `docker compose -f compose.yaml config` and `-f compose.production.yaml config` |
| Container smoke (bind mount) | `tools/smoke/mounted-resources.sh`: build image, `docker run --read-only --cap-drop ALL --user node -v fixture:/resources:ro`, check `/health` counts, `/library` HTML block lists the fixture books, a mounted book path returns the bytes, CSP header equals the default, the rejected fixture file is in the logs, and a second run with a symlink-escape fixture logs `outside the folder`. Run by the engineer (result in the PR) and added to the reader dry run in `RELEASING.md` |
| Existing tests | `pnpm -r test`, `typecheck`, `lint`, `build`, `test:e2e` |

## 15. Implementation chunks

1. `docs(adr): accept 0035 reader host-mounted books and fonts` (ADR status,
   ADR 0005 status note, `docs/conventions.md`)
2. `feat(reader): add the resource folder and font role settings`
   (`schema.ts`, `known-vars.ts`, config tests)
3. `feat(reader): scan a mounted folder with containment and limits`
   (`resources/limits.ts`, `resources/scan.ts`, scan tests, fixture helper)
4. `refactor(reader): share library entry building with the server`
   (`src/library/entry.ts`, `plugins/library.ts`)
5. `feat(reader): validate mounted books and merge them with the library`
   (`resources/books.ts`, tests)
6. `feat(reader): serve mounted books and inject the runtime library index`
   (`resources/load.ts`, `run.ts`, `html.ts`, `handler.ts`, `index.html`,
   `runtime-index.ts`, server tests)
7. `feat(reader): read the library from the injected index in the browser`
   (`library-source.ts`, `main.tsx`, `boot.ts`, client tests)
8. `feat(reader): register mounted woff2 fonts and font roles`
   (`resources/fonts.ts`, `server/fonts.ts`, tests)
9. `test(reader): cover mounted books and fonts end to end`
   (`e2e/mounted-resources.spec.ts`, helpers)
10. `build(reader): read resources from /resources in the image`
    (`Dockerfile`, `tools/smoke/*`)
11. `feat(compose): document the resources bind mount`
    (`compose.yaml`, `compose.production.yaml`, env example, compose test)
12. `docs(reader): document host-mounted books and fonts`
    (README, `production.md`, `startup-errors.md`, `RELEASING.md` dry-run
    step, CHANGELOG)
