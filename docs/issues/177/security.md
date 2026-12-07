# Security review (plan): #177 reader books and fonts from a host mount

- Mode: plan, round 1
- Reviewed: [`architecture.md`](architecture.md),
  [ADR 0035](../../decisions/0035-reader-host-mounted-books-and-fonts.md),
  [`spec.md`](spec.md), [#176 `security.md`](../176/security.md) (C1-C15,
  A4), ADR 0034, and the code the plan touches
  (`apps/reader/server/{run,html,handler,static-files}.ts`,
  `plugins/library.ts`, `src/content/{parse,quote,content-id}.ts`,
  `src/config/schema.ts`, `compose.production.yaml`, the production nginx
  template)
- Verdict: **PASS** (critical 0, high 0, medium 3, low 7)

The design is sound. No request reaches the mount (B1). Served bytes are
exactly the validated bytes, at server-built hashed paths. File names never
reach URLs or CSS. Mounted data goes through the build-time content parser
and the #176 face gate, and the CSP does not change. Nothing blocks. The
medium findings are about bounding startup work and doing the containment
checks in the right order. The required controls below close them.

## 1. Assets and trust boundaries

| Asset | Why it matters |
|---|---|
| `index.html` as served | Gains a third server-filled block (`#reader-library`) built from mounted titles, langs and IDs |
| Font stylesheet | Gains `@font-face` rules and role values from host file names and env |
| In-memory file map | Gains up to 520 entries from the mount; it is still the only thing served |
| Container file system | A symlink in the mount resolves *inside the container* (`/proc/self/*`, `/app/*`, `/etc/*`) |
| Reader availability | Startup reads, parses and holds up to 80 MiB under `mem_limit: 256m`; an OOM-kill at startup is a restart loop |
| Operator logs | Host file names and quoted content reach `stderr` |

Trust boundaries:

1. **Host folder → reader process (new).** Whoever can write the host folder
   (the operator, a sync tool, a shared folder, or books downloaded from
   third parties) controls file names, bytes, symlinks, special files and
   timing. Treated as untrusted.
2. Reader process → browsers: HTML block, CSS, served book and font bytes.
3. Operator env (`READER_RESOURCES_*`, `READER_FONT_*`) → server config.
   Trusted, but validated and echoed only through `shown()`.

## 2. Threats (STRIDE, brief)

| # | Who | Can do what, to what | Covered by |
|---|---|---|---|
| T1 | Folder writer | Inject HTML/JS through a book title, lang or ID into the `#reader-library` block | Strict content schema, `UNSAFE_IN_SCRIPT` escaping, three-placeholder splice (#176 C6), client zod re-validation |
| T2 | Folder writer | Inject CSS through a font file name (family) or a role value | Name pattern, #176 C1/C3/C4, constant licence line (R10) |
| T3 | Folder writer | Read container files through a symlink (`/proc/self/environ`, `/app/...`) or a swap race, and have them served | R4/R5 + S1/S2; also served only if they pass the content parser or the WOFF2 check |
| T4 | Folder writer | Hang startup with a FIFO or device, or exhaust memory, CPU or logs with many, large or deeply nested files | R5, R8 + S3-S5 |
| T5 | Folder writer | Spoof or garble operator logs with control or bidi characters in file names | R11 + S6 |
| T6 | Folder writer | Replace a bundled book or font (content or glyph spoofing) | By design (Gate 1 decision 3, D1); log line per override |
| T7 | Any visitor | Download every mounted book, even with `READER_LIBRARY=off` / `single-book` | By design; S9 (docs) |
| T8 | Request sender | Traverse into the mount through URLs | B1/R2: in-memory map only, handler unchanged |

## 3. Findings in the plan

| # | Severity | Location | Issue (attack scenario) | Fix |
|---|---|---|---|---|
| M1 | Medium | ADR 0035 R8 and the limits table; architecture 4.2, 7 log reasons | The caps are written as caps on *loaded* files ("once a count or total cap is reached…"). If rejected files don't use up the budget, a folder holding 2,000 namespaces × 2,000 invalid 5 MiB files gets every file opened, read and `JSON.parse`d. The "entries cap" is per directory, not global, and each rejected file gets its own log line. Startup can take hours and write millions of log lines, and the healthcheck start period passes long before that (restart loop). | S3: a global read budget per subfolder. Every file opened, valid or not, uses up the count and byte budget, and the bytes counted are the bytes actually read. Add a global entries cap and one summary line after the cap instead of a line per file. |
| M2 | Medium | ADR 0035 R4/R5; architecture 4.2, 10 "TOCTOU" | The order of operations is not specified. If it is realpath → contain → stat → open (realpath), a host process can swap an **intermediate** directory component for a symlink between check and open. `O_NOFOLLOW` only guards the last component, so the open then lands outside the folder. Separately, R5 checks `size <= cap` from `fstat`, but procfs and similar files report size 0, so the size check proves nothing for them. | S2: open first, then verify the descriptor. `fstat(fd)` must equal `stat` of the contained real path taken *after* the open (dev and ino). Read in a loop up to `cap + 1` bytes and never trust `st.size`. |
| M3 | Medium | ADR 0035 limits ("to fit the 256 MiB production memory limit"); architecture 10 "Memory" | 80 MiB of held Buffers is fine. The risk is the transient peak: one 5 MiB file of tiny objects (`[{"a":1},…]`) or a UTF-16 string can cost 50-150 MiB of V8 heap during `JSON.parse` and zod with `reportInput`, on top of the held bytes, the `dist/` map and the baseline. No test measures it, and the planned "near-cap total" test uses sparse files that are never parsed. An OOM-kill at startup is a restart loop. | S4: a container smoke under `--memory 256m` with a worst-case parse fixture, with peak RSS recorded in the PR. Lower the books total if it doesn't fit (see section 6). |
| L1 | Low | ADR 0035 R11 | `truncate()` (`src/content/quote.ts`) does not escape anything, and `name not allowed` lines log the raw hostile name. R11 says the path and reason are escaped, but it doesn't say the *whole line*, and the existing escape set doesn't cover bidi controls (U+202A-202E, U+2066-2069), which can make a log line read backwards. | S6: apply `escapeControls` to the whole line (path, reason, `<dir>`, family), plus bidi and other format characters, and cut to 120 characters after escaping. |
| L2 | Low | ADR 0035 B1 (`<sha256:16>`) | 64 bits allows a birthday collision with about 2^32 hashes, which is cheap. A folder writer can make two books or fonts share a path. The plan makes that a `Startup error` ("key clash") for books, so it's a denial of service by someone who can already break the folder. | Use 32 hex characters (128 bits) for mounted paths, or treat a clash as a per-file rejection, not a startup failure. |
| L3 | Low | ADR 0035 R3, limits "2,000 per folder level"; architecture 4.2 "sorted `readdir`" | `readdirSync` lists the whole directory into memory before any cap applies (a million entries is about 100 MiB of strings). | Iterate with `fs.opendirSync` and stop at the cap. Over the cap, the folder is skipped with one line (deterministic, unlike a partial unsorted list). Sort only what was read. |
| L4 | Low | ADR 0035 "Fonts per mode", `google` | The plan says a replaced bundled family is dropped from the Google URL, but it doesn't say mounted family names never go *into* it. A mounted family in the Google `<link>` would leak the operator's font names to Google, and the request would fail. | S7: only bundled, manifest-listed families go into the Google URL. Test with a mounted family in `google` mode. |
| L5 | Low | ADR 0035 E1 ("`/health` is public behind nginx") | Not accurate: `deploy/production/nginx/templates/https.conf.template` returns 404 for `/health`. The counts are low-sensitivity either way, but the ADR text should match, so nobody later "fixes" nginx to match the ADR. | Reword E1 to say: not public in production (nginx 404), counts only in case it is exposed elsewhere (dev compose, `docker run -p`). |
| L6 | Low | ADR 0035 B1, Consequences; README plan | Every mounted book is downloadable by anyone who can load the page. The full index is in every `index.html`, even with `READER_LIBRARY=off` or `single-book`. An operator may assume a "hidden" book stays private. | S9 (docs): the README states that everything in the mount is public to every visitor, whatever `READER_LIBRARY`/`READER_ENTRY` say. |
| L7 | Low | Architecture 4.6 mounted loader | The client trusts that `/assets/books/<file>.json` holds the entry's book. A mismatch can't come from the server as designed, but checking it costs nothing. | After parsing a mounted book, the client checks `document.contentId === entry.contentId`, else returns the `invalid-content` outcome. |

Advisory (by design, no fix asked): with D1 replace-by-name, a mounted font
can redraw the glyphs of a bundled family. The reading text then *shows*
different words than the bytes contain (glyph-substitution spoofing). This
is inherent in letting operators mount fonts. Keep the
`replaces the bundled font family` log line and mention it in the README.

## 4. Required controls (part of the plan)

These add to ADR 0035 R1-R12 and #176 C1-C15. I check each one in code mode.

**File system**

- **S1. Symlinks (whichever of F1/F2 is chosen).** `realpath(root)` once at
  startup. Containment uses `real === rootReal || real.startsWith(rootReal + sep)`
  (with `sep`, so `/resources-evil` fails). It also applies to the `books/`
  and `fonts/` subfolders and to every namespace directory. Directories are
  read only through their contained real path. With F2: `lstat` each entry,
  reject `isSymbolicLink()` with `symlink not allowed` (a reason added to
  the log reasons list), and still run S2.
- **S2. Open, then verify the descriptor.** Order, per file:
  `fd = open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)` → `st = fstat(fd)` →
  `isFile()` else reject → `real = realpath(path)` → containment (S1) →
  `st2 = stat(real)` → require `st.dev === st2.dev && st.ino === st2.ino`
  → bounded read from `fd`: loop reads until EOF or `cap + 1` bytes, never
  trusting `st.size`, and more than `cap` bytes is a rejection. Always
  `close(fd)` (`try/finally`). On Linux the engineer may use
  `readlink('/proc/self/fd/<fd>')` instead of `realpath` + `stat`; either
  way the check runs *after* the open. Test with the injectable `fs`: a
  dev/ino mismatch is rejected, and a 0-size `fstat` with more bytes
  readable is capped.
- **S3. Bounded startup work.** Per subfolder, budgets that every opened
  file uses up, valid or not: books at most 500 files read and 64 MiB read,
  fonts at most 20 and 16 MiB (or the Gate 2 values). A file is counted
  before parsing. Global entries cap per subfolder (books 2,000 entries over
  both levels, fonts 200). After any cap: no more opens, one line
  `Resources: books: limit reached (<n> files/bytes), <m> more not read`
  instead of one line per file. Rejected-file log lines are capped as well
  (for example the first 100, then a count). Test: 600 invalid books → at
  most 500 opens (spy `fs`), and the log has at most cap + 2 lines.
- **S4. Memory evidence.** `tools/smoke/mounted-resources.sh` (or a second
  smoke) runs the image with `--memory 256m --read-only --cap-drop ALL
  --user node`. Fixture: books up to the total cap made of worst-case JSON
  for the parser. Examples: maximum pages × blocks of 1-character texts,
  long titles at the limit, and a 5 MiB invalid file of
  `[{"a":1},{"a":1},…]` read before the valid ones. Plus fonts up to their
  total. The container must reach healthy. Record peak RSS
  (`docker stats --no-stream` or `/sys/fs/cgroup/memory.peak`) in the PR. If
  peak RSS > 200 MiB, lower the books total (and record it under
  Deviations). Parse files one at a time, drop the decoded string and the
  parsed document before the next file, and don't keep zod issue objects.
- **S5. Special files never block.** FIFO, socket and device entries are
  rejected by `fstat().isFile()` on an `O_NONBLOCK` descriptor. The test
  creates a FIFO with no writer and asserts the scan finishes (timeout
  guard), as planned.

**Rendering and serving**

- **S6. Logs.** Every `Resources:` line is passed whole through
  `escapeControls`, extended (or a sibling function) to also replace
  U+200B-200F, U+202A-202E, U+2060-2069 and U+FEFF. Only then is it cut to
  120 code points. No file bytes appear in a log except
  `describeContentError` output, which quotes at most 40 characters and is
  escaped too. No `Startup error` text contains a file name or content.
  Test: a file named `a\u001b[31m‮.json` and one with a newline give
  one line each, with `?` in place.
- **S7. Fonts in CSS and links.** Mounted faces go only through #176 C1
  (`validateFace`), C3 (path rebuilt or matched, key in the map) and C4
  (roles). `READER_FONT_UI` and `READER_FONT_READING` go through the C1
  family pattern before any lookup. Errors and the `system` warning show
  them only via `shown()`. Mounted family names never appear in the Google
  `<link>` URL or the preconnect, and that URL still passes #176 C5's origin
  test. No mounted text other than the validated family reaches the CSS
  (R10).
- **S8. Library block.** Built only from the fields of the 4.5 schema,
  serialised with the existing `UNSAFE_IN_SCRIPT` escape (reuse the
  function, no copy), and spliced by #176 C6 for all three placeholders.
  The client parses it with the same strict zod schema (`.strict()`,
  `file` `^[0-9a-f]{16}$` or 32 hex per L2, `dir` enum, `contentId` via
  `isContentId`, entry count ≤ 2,000), and an invalid block shows the "not
  set up" screen. Titles are rendered only as React text (no
  `dangerouslySetInnerHTML`, no `innerHTML`, not in an attribute other than
  `title`/`aria-*`). Tests as planned (`</script><script>`, U+2028, `$&`,
  placeholder text in a title). L7's `contentId` check is included.
- **S9. Docs.** The README "Your own books and fonts" section says: the
  mount is public (L6); use `:ro`; only readable by uid 1000 is needed (no
  `chmod 777`, no `chown` of the host folder to anyone else); the symlink
  rule as chosen; fonts can change what text looks like (glyph advisory);
  restart to reload.
- **S10. CSP and headers.** CSP is byte-identical per `READER_FONTS` mode
  with and without a mount (as planned). Mounted books are served as
  `application/json; charset=utf-8` and fonts as `font/woff2`, with
  `nosniff` and all existing security headers (same `send()` path). No new
  route handler: mounted files are entries in the same map.
- **S11. Config.** `READER_RESOURCES_DIR` must be absolute and must not
  contain NUL. Each of the four variables is in `KNOWN_READER_VARIABLES` and
  none is in `PublicConfig` (test). The mount is never written to: the spy
  `fs` in `resources-run` fails on any write, `mkdir`, `chmod`, `rename`,
  `unlink` or `open` with write flags.

## 5. Gate 2 questions: security view

- **Q6, symlinks (F1 vs F2): recommend F2 (refuse every symlink).** A bind
  mount resolves symlinks *inside the container*. So an absolute host link
  like `/home/me/books/x.json` doesn't work under F1 anyway, and the only
  links F1 makes useful are relative links within the folder, which is a
  niche. What F1 adds is exactly the code most likely to go wrong
  (realpath, prefix checks), and when it goes wrong it reaches container
  files (`/proc/self/environ`, `/app/...`). F2 needs the same S1/S2
  machinery for intermediate directories, so it costs nothing extra and
  rejects more. **F1 is acceptable (not blocking)** if S1 and S2 are
  implemented as written. Even an escape would be served only if the target
  parses as valid content JSON or WOFF2, which limits the impact.
- **Q3, total caps 64 MiB books / 16 MiB fonts: acceptable, conditional on
  S3 and S4.** The 80 MiB held is off-heap Buffers and fits 256 MiB. The
  real risk is the transient parse peak of one worst-case 5 MiB file (M3),
  which the totals don't control. Keep 64/16 if the S4 smoke stays under
  about 200 MiB peak RSS. Otherwise lower books to 32 MiB (500 books average
  far below 5 MiB in practice). The budgets must count bytes *read*,
  including rejected files (M1).
- **Q2, D1 role settings plus replace by name:** no objection with S7. The
  glyph-spoofing advisory goes in the README.
- **Q5, `/health` counts:** no objection (counts and enum only, nginx 404s
  it in production; fix the ADR wording, L5).
- **Q7, `replace` with a missing folder is a `Startup error`:** agree (fails
  closed. Otherwise a typo in the mount silently serves an empty library).
- **Q8, `system` mode ignores mounted fonts:** agree. The fonts are also
  not added to the map (nothing served that isn't used).

## 6. What I will check in code mode

- S1-S11, ADR 0035 R1-R12, and the #176 controls C1, C3-C6, C8 and C12 as
  they apply to mounted data.
- `server/resources/scan.ts`: the exact order of open, fstat, realpath,
  containment, dev/ino and bounded read; `finally` close; budgets used up by
  rejected files; `opendir`-bounded listing; no write APIs imported.
- Tests: symlink in/out (file and directory, intermediate component), FIFO,
  0-size `fstat` with content, 501/601 files, per-file +1 byte, total caps,
  log-line escaping and caps, injection in titles and font names, CSP
  literals per mode with a mount, `/health` with no names.
- The S4 smoke result and peak RSS in the PR.
- `html.ts` three-placeholder splice; `library-source.ts` strict parsing and
  the `contentId` check; no new `innerHTML`.
- gitleaks on the PR commits, semgrep on changed files, `npm audit` (no
  new dependency is planned; any lockfile change is a finding to explain).
