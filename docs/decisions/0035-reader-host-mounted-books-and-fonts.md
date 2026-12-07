# 0035. Reader books and fonts from a host-mounted folder

- Status: Accepted (Gate 2, 2026-12-07: user chose A1, B1, C1, D1, E1
  and F2, refusing every symlink, instead of the recommended F1; totals
  32 MiB books / 16 MiB fonts after the memory smoke)
- Date: 2026-12-07
- Issue: #177
- Extends: [ADR 0005](0005-reader-configuration-and-content-selection.md)
  (D1 build-time index: a second, runtime source is added; D1 stays for the
  bundled books) and
  [ADR 0034](0034-reader-web-fonts-and-delivery-modes.md) ("Open list":
  mounted faces join the server's face list). Depends on ADR 0034 as it is
  finally accepted, and on the #176 security controls C1-C15
  ([`docs/issues/176/security.md`](../issues/176/security.md)).

## Context

The published reader image (ADR 0023) serves only what was built into it:
the Vite plugin validates and indexes `apps/reader/content/` (ADR 0005 D1),
and the only runtime content is a `?src` fetch in the browser (ADR 0006).
Operators want their own books and fonts without rebuilding the image, from
a folder on the host that is bind-mounted into the container (#177).

Gate 1 decisions (user, 2026-12-07):

1. Default merge mode `add`; `replace` lists only mounted books.
2. One mount, `/resources`, with `books/` and `fonts/` subfolders.
3. In `add` mode a mounted book with a bundled book's content ID overrides
   it, with a log line.
4. Host changes are picked up on container restart only.
5. Limits: 5 MiB per book (as `?src`), at most 500 books; 2 MiB per font, at
   most 20 fonts.
6. Fonts: WOFF2 only; display name from the file name.
7. Rejected files: a server log line, plus a count on the health output.
8. The server builds the library index at startup and serves it, merged with
   the build-time index.

Forces:

- Content from the mount is **untrusted input** that reaches the server's
  memory, the served HTML, the served CSS and every reader's browser. It
  must pass exactly the build-time validation (ADR 0004, 0028: zod, strict,
  limits) and the #176 face validators (C1-C4).
- The server's security property today: requests are answered only from an
  in-memory map built at startup; no request reaches the file system
  (`server/static-files.ts`). It must stay true.
- The CSP (ADR 0006, ADR 0034 per mode) must not widen. Mounted files are
  served from the reader's own origin, so `connect-src 'self'` and
  `font-src 'self'` already cover them.
- The image runs as `USER node` (uid 1000) with a read-only root file system
  in both compose files, and a 256 MiB memory limit in production.
- Not mounted: the reader behaves exactly as today.

## Options

### A. How the browser learns about mounted books

1. **The server injects the merged library index into `index.html`
   (recommended)**, as a `<script type="application/json"
id="reader-library">` block in a new `<!--reader-library-->`
   placeholder, exactly like the config block (ADR 0005 E1). No extra
   request, no loading state, CSP-safe (never executed), `<`/`>`/`&`/U+2028/
   U+2029 escaped by the same `serialiseConfig`-style escaping. The block is
   empty (placeholder removed) when no folder is mounted, so the page is
   then what it is today. The client re-validates it with a strict zod
   schema.
2. A `GET /library-index.json` fetched at boot. One more round trip and a
   loading state, the reason ADR 0005 rejected D2 and E2.
3. Generate the virtual module at runtime. Impossible: it is compiled into
   the bundle.

### B. How the browser loads a mounted book's text

1. **The server keeps each validated file's bytes in memory and serves them
   at a server-built, content-hashed path (recommended)**:
   `/assets/books/<sha256:32>.json`, `application/json`, immutable cache.
   The client fetches it same-origin through the existing `fetchText`
   (timeout, 5 MiB cap, `redirect: 'error'`) and runs the usual
   parse/validate/fingerprint path. The path contains no file name and no
   content ID. Bytes served are exactly the bytes validated.
2. Read the file from the mount per request. Breaks the "no request reaches
   the file system" property, and serves bytes that may differ from what was
   validated (host edits).
3. Inline every book in the HTML. Up to hundreds of MiB per page view.

### C. Merge mode, collisions, and the setting names

1. **`READER_RESOURCES_DIR` (path of the folder) and
   `READER_RESOURCES_MODE=add|replace`, default `add` (recommended)**. The
   image sets `ENV READER_RESOURCES_DIR=/resources`, so mounting is enough;
   outside the image it is unset by default and nothing is read. Collision
   in `add`: the mounted book replaces the bundled one (Gate 1), one log
   line per collision.
2. Two mount points (`/books`, `/fonts`). Rejected at Gate 1.

### D. What "selectable like bundled fonts" means

#176 has no font picker: the served stylesheet maps two roles (`--font-ui`,
`--font-reading`) to families from the manifest.

1. **Two role settings plus override by family name (recommended).**
   `READER_FONT_UI` and `READER_FONT_READING` name any family the server
   knows (bundled or mounted); default: the manifest roles. A mounted family
   whose name equals a bundled family replaces all bundled faces of that
   family (log line), the same rule as for books. So an operator either
   names a new family in a role variable, or drops in files named like a
   bundled family to replace it.
2. Override by family name only. No way to use a new family name without a
   rebuild.
3. A reader-facing font picker. New UI, new browser storage, a designer
   phase: out of scope for #177 (a follow-up issue if wanted).

### E. Where rejected files are reported

1. **`stderr` lines prefixed `Resources:` plus counts on `/health`
   (recommended).** `/health` gains a `resources` object only when a folder
   is mounted, so its body is unchanged otherwise (ADR 0023 C1):
   `{"status":"ok","version":"X.Y.Z","resources":{"mode":"add","books":{"loaded":3,"rejected":1},"fonts":{"loaded":2,"rejected":0}}}`.
   Counts only: never a file name, path or reason. `/health` is not public
   in production (the nginx template answers it with 404); the rule is for
   deployments that expose it elsewhere (dev compose, `docker run -p`).
2. A status page listing rejected files. Leaks host file names to anyone;
   more UI.

### F. Symlinks

1. Followed only when the target's real path is inside the folder's real
   path (the architect's recommendation): `fs.realpath` of the root once, of each entry, and a
   prefix check on `root + path.sep`; anything else is rejected and logged.
   Lets operators organise files with links inside the mount.
2. **Never follow any symlink (chosen at Gate 2, as the security review
   recommended)**. Simpler and stricter, slightly less convenient. A bind
   mount resolves links inside the container, so host-absolute links
   don't work under F1 anyway. Every entry is checked with `lstat` and a
   symlink is rejected with `symlink not allowed`; the containment and
   descriptor checks (R4, R5) still run against swaps.

## Decision

A1, B1, C1, D1, E1, F2.

**Layout** (all optional; anything else in the folder is reported and
skipped, dotfiles are skipped silently):

```
/resources/
  books/<namespace>/<slug>.json   # path must equal the content ID (as bundled, ADR 0005)
  fonts/<Family Name>-<weight>.woff2
```

**Settings** (server only, never in `PublicConfig`):

| Variable                | Values             | Default                     | Rules                                                                                                |
| ----------------------- | ------------------ | --------------------------- | ---------------------------------------------------------------------------------------------------- |
| `READER_RESOURCES_DIR`  | absolute path      | unset (image: `/resources`) | not absolute or contains NUL: `Config error`; missing folder: nothing loaded, behaves as today       |
| `READER_RESOURCES_MODE` | `add` \| `replace` | `add`                       | other value: `Config error`; `replace` with the folder missing: `Startup error`                      |
| `READER_FONT_UI`        | a family name      | manifest role               | family pattern (C1) else `Config error`; must name a known family after loading, else `Config error` |
| `READER_FONT_READING`   | a family name      | manifest role               | same                                                                                                 |

Exact, case-sensitive values via the existing `parseChoice`; values shown
through `shown()`.

**Limits** (constants in `server/resources/limits.ts`, not settings):

|                             | Per file                | Count                                    | Total  |
| --------------------------- | ----------------------- | ---------------------------------------- | ------ |
| Books                       | 5 MiB (5,242,880 bytes) | 500                                      | 32 MiB |
| Fonts                       | 2 MiB (2,097,152 bytes) | 20                                       | 16 MiB |
| Directory entries looked at |                         | books 2,000, fonts 200 (over all levels) |        |

The count and total caps are **read budgets** (security S3): every file
opened uses them up, valid or not, and the bytes counted are the bytes
actually read. Once a budget is used up nothing more is opened, and one
line `Resources: books: limit reached (<n> files), <m> more not read` (or
`bytes`) replaces the per-file lines. Rejected-file lines stop after 100,
followed by one count line. A directory with more entries than the entries
cap is skipped with one line. Gate 2 set 64 MiB / 16 MiB, conditional on
a container smoke under `--memory 256m` staying below about 200 MiB peak
RSS, else 32 MiB for books. The smoke
(`apps/reader/tools/smoke/mounted-resources.sh`) measured a cgroup peak of
207 MiB with 64 MiB and 167 MiB with 32 MiB, so the books total is
32 MiB.

**Reading the folder (security controls R1-R12, at startup only):**

- **R1. Startup only, read-only.** The folder is read once, before
  `listen`. Nothing writes to it (no `fs.write*`, `mkdir`, `chmod`); a test
  runs the scan on a folder made read-only. Changes need a restart.
- **R2. No request ever reaches the mount.** Accepted bytes go into the
  in-memory file map at server-built paths; the handler is unchanged.
- **R3. Fixed shape.** `books/` is read exactly two levels deep
  (`<namespace>/<slug>.json`), `fonts/` one level; no recursion, so no loop.
- **R4. No symlinks, containment.** `realpath(root)` once; every entry is
  `lstat`ed and a symlink is rejected (`symlink not allowed`, F2). Every
  directory read and every file is also checked by real path: require
  `real === rootReal || real.startsWith(rootReal + sep)`; else rejected
  ("outside the folder"). Directories are listed with `opendir`, stopping
  at the entries cap.
- **R5. Open, then verify the descriptor (security S2).** Per file:
  `open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)` (constants undefined on
  Windows count as 0) -> `fstat(fd)`, `isFile()` -> `realpath(path)` and
  containment -> `stat(real)` with the same `dev`/`ino` as the descriptor
  -> read from the descriptor in a loop up to `cap + 1` bytes, never
  trusting `st.size`; more than `cap` is a rejection; `close` in
  `finally`. FIFOs, devices and sockets never block or get read.
- **R6. Names.** Directory and file names must match
  `^[a-z0-9][a-z0-9.-]*$` (books) or the font name pattern below before any
  further use; the book's relative path must equal `<contentId>.json`
  (`isContentId`, which already refuses `..`). Names are never used in a
  served URL or in CSS.
- **R7. Same validation as build time.** Books: `parseContentText` (strict
  zod v1/v2, ADR 0004/0028 limits), UTF-8 required. Fonts: `wOF2` signature,
  header `length` equal to the file size, `numTables` 1-64; the browser's
  font sanitiser does the rest.
- **R8. Caps.** As in the table; a file uses up the budgets when it is
  opened, before it is parsed.
- **R9. Fonts through the #176 gate.** A mounted face gets: family from the
  file name (`_` becomes a space, must then pass the C1 family pattern
  `^[A-Za-z0-9][A-Za-z0-9 ]{0,63}$`, no double or trailing space), weight
  from the suffix (`100`-`900` in steps of 100; no suffix means 400),
  style `normal`, unicode-range the constant `U+0-10FFFF`, and the
  server-built path `/assets/fonts/mounted-<weight>-<sha256:32>.woff2`
  (pattern `^/assets/fonts/mounted-[1-9]00-[0-9a-f]{32}\.woff2$`, must be a
  key in the served map: C3). It then passes `validateFace` (C1) like every
  bundled face. Two files giving the same family and weight: the first in
  sorted order wins, the second is rejected.
- **R10. No mounted free text in CSS** (#176 M1, C2). The licence comment
  gets only the constant line `Operator-provided fonts: licensing is the
operator's responsibility.` when mounted faces exist. No `OFL.txt` or
  other metadata is read from the mount.
- **R11. Logs.** One line per rejected file and per override on `stderr`:
  `Resources: books/acme/x.json skipped: <reason>`; the relative path and
  the reason pass the existing control-character escaping and are cut to
  120 characters (the whole line is escaped, including bidi and other
  format characters, security S6); reasons from content errors use `describeContentError`
  (already quotes at most 40 characters). Never the file's content beyond
  that. One summary line:
  `Resources: 3 of 4 books and 2 of 2 fonts loaded from /resources (mode add)`.
- **R12. Errors don't crash.** A bad file is skipped. Only folder-level
  problems stop the server, with a fixed `Startup error`: the folder (or its
  `books/`/`fonts/` subfolder) exists but is not a readable directory, and
  `replace` with a missing folder.

**Library.** The server merges: in `add`, bundled entries, then mounted
entries (a mounted ID replaces the bundled entry in place); in `replace`,
mounted entries only. The merged IDs feed `parseReaderConfig` (so
`READER_BOOK` may name a mounted book and the "library on but no books"
rule sees the merged list). The injected block:
`{"v":1,"mode":"add","entries":[{"contentId":"acme/x","title":"…","lang":"he","dir":"rtl","file":"<sha256:32>"}]}`
(`file` only for mounted entries). The client builds the URL
`/assets/books/<file>.json` itself from the validated 32-hex value; bundled
entries use the `virtual:reader-library` loaders.

**Fonts per `READER_FONTS` mode (ADR 0034):**

| Mode     | Mounted faces                                                                                                            | Role settings                  | CSP                                                      |
| -------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------ | -------------------------------------------------------- |
| `self`   | rendered in the self stylesheet, served from the map                                                                     | applied                        | unchanged                                                |
| `google` | rendered in the self stylesheet (same origin); a bundled family a mounted family replaces is dropped from the Google URL | applied                        | the `google` CSP of ADR 0034, unchanged by mounted fonts |
| `system` | not rendered, not served; one log line `Resources: READER_FONTS=system, N mounted fonts not used`                        | ignored with a `Warning:` line | unchanged                                                |

**CSP.** Byte-identical to ADR 0034's output for the same mode; a test
asserts it with a mounted folder.

**Image.** `ENV READER_RESOURCES_DIR=/resources` in the runtime stage; no
directory is created. `USER node` stays; the operator makes files readable
by uid 1000 (or world-readable) and mounts with `:ro`.

## Consequences

- Easier: operators add or curate books and fonts with a bind mount and a
  restart, no rebuild; one validation path for bundled and mounted content;
  the face list of ADR 0034 is used as designed.
- Harder: startup reads up to 80 MiB and holds it in memory; startup time
  grows with the folder (bounded by the caps). Dev and preview servers
  (`pnpm dev`, `vite preview`) do not read a mounted folder; only the
  production server does (documented).
- A mounted book that overrides a bundled ID has a different fingerprint
  from the same ID on other deployments, so mixed groups see the existing
  `different-content` outcome. Documented.
- In `replace` mode the bundled books' hashed text chunks are still in
  `/assets` (public in the image anyway) but not listed or openable by
  `?book`.
- Licensing of mounted fonts is the operator's; the reader serves no
  licence text for them.
- `/health` gains an optional `resources` object; monitors that compare the
  whole body must allow it (only when a folder is mounted).
- A reader-facing font picker, live reload, and other formats (woff, ttf,
  otf) stay out of scope; each would be a new ADR.
