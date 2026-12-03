# Security review (plan): #125 authoring aid for verse texts

Reviewed: [architecture.md](architecture.md) (commit 6ae47d1),
[spec.md](spec.md), [ADR 0028](../../decisions/0028-content-schema-v2-verses-and-flags.md),
[#123 security.md](../123/security.md), and the code the plan reuses:
`apps/reader/src/content/` (`parse.ts`, `schema-v2.ts`, `schema.ts`,
`quote.ts`, `content-id.ts`), `apps/reader/plugins/library.ts`,
`apps/reader/Dockerfile`, `.dockerignore`, `tsconfig.server.json`.

The architect marked the plan `Security-sensitive: no`. The orchestrator ran
this review anyway because the tool parses text files, resolves paths and
writes files, and its output becomes bundled content. I agree with the
classification for the app: nothing here ships in the image or the bundle.
The tool still handles text that is often pasted from somewhere else or
received from another person, so its input and what it prints are treated as
untrusted below.

**Verdict: PASS**: critical 0, high 0, medium 1, low 5. The plan already has
the main defences (size cap before decoding, strict UTF-8, no output before
full validation, exclusive create, no clobbering without `--force`, the
reader's own parser as the only validator, no network, no new dependency).
The required controls below make those exact and close the gaps found.

## Assets and trust boundaries

- **Assets:** the author's files (the input and anything near `--out`); the
  author's terminal (it prints diagnostics); the integrity of the bundled
  books built from the output (they are rendered for every reader); the
  reader image and bundle (must not gain the tool or anything it builds).
- **Boundary 1, text file / stdin to the tool:** untrusted content (copied
  from web pages, documents or sent by someone else). Can contain control
  characters, escape sequences, bidi controls, lone surrogates (after
  decoding: invalid UTF-8 is refused), huge lines, millions of lines.
- **Boundary 2, the tool to the file system:** the output path is chosen by
  the author or derived from the input path; the target may already exist,
  be a symlink, a directory, or the input itself under another spelling.
- **Boundary 3, the tool to the terminal:** diagnostics quote file values,
  tokens and the input path on stderr; `--out -` writes the JSON to stdout.
- **Boundary 4, output to the reader:** the JSON is copied into
  `apps/reader/content/` by hand and validated again by the library build
  (`plugins/library.ts` calls `parseContentText`). The #123 controls (strict
  schema, bidi refusal in verse and flag labels, lone-surrogate refusal,
  text-only rendering, CSP, Trusted Types) apply there unchanged.
- No privilege boundary: the tool runs as the author, with the author's
  rights. Writing wherever the author names with `--out` is intended.

## Threats (STRIDE, brief)

| Threat | Who / how | Plan's answer / gap |
|---|---|---|
| Tampering (terminal) | A file with ESC/OSC/CSI sequences in an unknown option, an undeclared `@flag`, a header key or the file name. The diagnostic echoes it and the terminal acts on it (OSC 52 can put a command into the clipboard, OSC 0 sets the title, CSI can hide or rewrite earlier lines) | Gap: `truncate` limits length only. Finding M1, control C5 |
| Tampering (misleading output) | Bidi controls in echoed values reorder the diagnostic, so the reported line or token looks different | Gap, same fix (C5) |
| Tampering (content) | Bidi controls in labels, lone surrogates, oversize fields slip into a bundled book | Reader refuses them (#123 C6, L4); the tool must pass values through unchanged (C8) |
| Tampering (file system) | `--out` or the default `.json` is a symlink to another file; plain `w` mode would write through it | `wx` (O_EXCL) and temp + rename never follow it (C3) |
| Tampering (data loss) | Output resolves to the input under a different spelling (case on Windows/macOS, `..`, symlink, hard link) and `--force` replaces the author's source | Gap: plan compares resolved strings only. Finding L1, control C4 |
| Integrity (partial output) | Write fails midway (disk full); stdin cap truncates the input silently and a shorter but valid book is written | Gaps in wording. Findings L2, L3, controls C1, C3 |
| DoS (memory) | `/dev/zero`, a FIFO, or a file that grows after `stat`: a size check by `stat` then `readFile` reads without bound | Gap: plan says "refused before decoding" but not how. Finding L2, control C1 |
| DoS (CPU) | Pathological lines against the grammar, many errors | Linear scanning, one anchored bounded regex, `Map` lookups, error list capped at 100 (C7) |
| Elevation (prototype) | `flag: __proto__ = x`, `@constructor`, header key `__proto__:` | `Map` lookups and fixed-key object literals (C6) |
| Information disclosure | Network use, telemetry | None planned; enforced by the boundaries test (C9) |
| Supply chain / image | New dependency; `dist-tools/` reaching the image | No dependency; image copies only `dist/` and `dist-server/`; L5 for the build context |

## Findings in the plan

No critical or high findings.

| # | Severity | Location | Issue (attack scenario) | Fix |
|---|---|---|---|---|
| M1 | Medium | architecture.md section 5, "Diagnostics on stderr ... Quoted file values go through the reader's `truncate`" | `truncate` (`src/content/quote.ts`) only shortens to 40 code points; it keeps control characters. The reader's own details also quote file values raw (`unknown flag "<value>"`). A file sent to an author with `@` + `ESC ] 52 ; c ; <base64> BEL` (fits in 40 code points) makes the error line write a short command into the clipboard on terminals that honour OSC 52, or hide/rewrite earlier output. The input path is also echoed. | C5: one sanitiser applied to every diagnostic line just before it is written (covers the tool's own messages, the reader's details and the path). Tests with ESC/CSI, U+009B, U+202E and a newline in a token, in a `@flag`, and in the file name. |
| L1 | Low | section 5, "Refused: output path equal to the input path (resolved)" | `path.resolve` doesn't see case differences on case-insensitive file systems (`Psalms.TXT` vs `psalms.txt`), symlinks or hard links. With `--force`, an output that is the input under another name replaces the author's source. It's the author's own data and needs `--force`, so low. | C4: also compare `fs.statSync(..., { bigint: true })` `dev`+`ino` of the input and an existing output; refuse when equal. |
| L2 | Low | section 5, "Input over 16 MiB ... refused before decoding; stdin reading stops at the cap" | "Stops at the cap" could be read as "convert the first 16 MiB": a cut-off verse list would then pass validation and be written, against AC6. For files, a `stat` size check followed by `readFileSync` is unbounded for FIFOs and devices (`stat` size 0) and races with a growing file. | C1: one bounded reader for file and stdin, reading at most cap + 1 bytes; more than the cap is an error (exit 2), never a truncation. |
| L3 | Low | section 5, "Without `--force` the file is created exclusively (`wx`)" | If writing the content fails after the exclusive create (disk full, quota), a partial `.json` is left behind, against AC6. | C3: on any write error, close and unlink the file the tool itself created (never a file it didn't create). |
| L4 | Low | section 4, "Values are passed through verbatim" | C0/C1 control characters (other than tab) are not refused by the reader in body text, so paste junk such as a stray ESC or U+0085 goes into a bundled book unnoticed. It renders as nothing or a box (no script risk; React text and `JSON.stringify` escape C0). | Optional: a warning (exit 0) naming the line when a text value holds U+0000-U+0008, U+000B-U+001F, U+007F-U+009F. Don't strip or change them (AC5/AC7). |
| L5 | Low | section 6 (ignores), `.dockerignore` | `.dockerignore` excludes `**/dist` and `**/dist-server` but not `dist-tools`. After a local `author` run, `apps/reader/dist-tools/` is sent in the Docker build context and copied into the build stage by `COPY apps/reader/ apps/reader/`. It never reaches the final image (only `dist/` and `dist-server/` are copied), so this is hygiene only. | Add `**/dist-tools` to `.dockerignore` along with `.gitignore` and `.prettierignore`. |

Not findings (checked):
- **Path traversal on `--out`:** not a vulnerability. The author names the
  path and the tool has only the author's rights. The tool never derives a
  path from file content, never writes into `apps/reader/content/` by
  itself (AC11), and never creates directories.
- **Symlink at the output path:** `wx` maps to `O_CREAT|O_EXCL` (`CREATE_NEW`
  on Windows), which fails on any existing entry, including a dangling
  symlink. With `--force`, `rename` replaces the link itself, not its
  target. The only side effect is that a symlink becomes a regular file
  (README note, C3).
- **ReDoS:** the tool's only regex (`^x([1-9][0-9]{0,8}) `) is anchored with
  bounded, unambiguous quantifiers. The reader's patterns it reaches
  (`LANG_PATTERN`, `content-id`, `FLAG_ID_PATTERN` after its length check,
  `BIDI_CONTROL`, `BLANK`) are linear and already face hostile `?src`
  files.
- **Bidi controls in labels:** refused by the reader (`schema-v2.ts`
  `shortLabel`, #123 L4) for verse `label` and flag `label`. The tool keeps
  them as written so the reader refuses them (C8, AC7).
- **Output escaping:** `JSON.stringify` escapes `"`, `\`, C0 and lone
  surrogates; no HTML or markdown is produced (AC5).
- **`--out -` to a terminal:** `JSON.stringify` does not escape C1 or bidi
  characters, so they reach a terminal raw if the author pipes a hostile
  file to stdout. This is the author's explicit choice to print the file's
  own text. Accepted: no change.

## Required controls (part of the plan)

- **C1 Bounded input.** One read function for files and stdin: open, then
  read in chunks until EOF or **cap + 1** bytes. More than the cap is a
  usage/I/O error (exit 2, no output, no partial conversion). Don't rely on
  `stat().size`. Decoding happens only after the read completes, with
  `TextDecoder('utf-8', { fatal: true })`, then the leading BOM is dropped.
  Tests: file over the cap (cap injected), stdin over the cap, exactly the
  cap is accepted, invalid UTF-8 refused.
- **C2 Nothing written on failure.** Output is opened only after syntax and
  `parseContentText` both succeed (AC6). Any failure exits non-zero and
  leaves no new file.
- **C3 Safe writes.**
  - Without `--force`: `fs.openSync(target, 'wx')`. Never `'w'` or
    `writeFileSync` without the `wx` flag on the target (those follow
    symlinks). On any write or close error: close, unlink the file just
    created, exit 2.
  - With `--force`: a temp file in the target's directory with an
    unpredictable name (for example `.<basename>.<crypto.randomUUID()>.tmp`)
    opened `'wx'`, written, closed, then `renameSync` over the target. On any
    error the temp file is unlinked. If the existing target is not a regular
    file or symlink (directory, FIFO, device), refuse even with `--force`.
  - No `mkdir`, no recursive creation, no `chmod`.
  - README notes that `--force` replaces a symlink at the output path with a
    regular file and leaves the link's target alone.
  - Tests: existing output without `--force` is untouched; with `--force` it
    is replaced; a symlink at the output (skip where symlinks need admin
    rights on Windows) is not followed; no temp file is left after success or
    a forced failure.
- **C4 Never replace the input.** Refuse (exit 2) when the resolved output
  equals the resolved input, **or** when the output exists and its
  `dev`+`ino` (`statSync(..., { bigint: true })`) equal the input's. Applies
  with and without `--force`. Not applicable to stdin. Tests: same path,
  `./x/../in.txt` spelling, and a hard link (or symlink where allowed) to the
  input with `--force`.
- **C5 Clean terminal output (M1).** Every line written to stderr goes
  through one function, applied last, that replaces each code point in
  U+0000-U+001F, U+007F-U+009F, U+061C, U+200B-U+200F, U+2028, U+2029,
  U+202A-U+202E, U+2066-U+2069 and U+FEFF with a visible `\u{XXXX}` escape.
  The function covers the input path, the tool's own messages and the
  reader's error details. Truncation via the reader's `truncate` still
  applies to quoted values, and it runs before the escaping so a pair is
  never split. Tests: ESC `[2J`, `ESC ] 52 ; c ; ... BEL`, U+009B, U+202E
  and an embedded `\r` in an unknown option token, in an undeclared `@flag`
  (reader detail), in an unknown header key, and in the input file name. The
  output contains none of those raw code points.
- **C6 No string-keyed object writes.** Header keys, option tokens and the
  source map use `Map`. Documents, pages, blocks and flags are built as
  object literals with fixed keys; no `obj[valueFromFile] = ...` anywhere.
  Tests: `flag: __proto__ = x`, `@__proto__ text`, `@constructor text`,
  header keys `__proto__:` and `constructor:` give a normal error or a
  reader error, never a crash or an extra key.
- **C7 Linear work.** Lines split by a single linear pass (or one
  `/\r\n|\r|\n/` split); no regex other than anchored ones with bounded,
  non-nested quantifiers; label scanning by `indexOf(']')`; the error list
  is capped at 100 plus "and N more"; each quoted token goes through
  `truncate`. Test: a cap-sized input of one long line and one of many short
  lines each convert or fail within the default test timeout.
- **C8 Pass-through, single validator.** The tool never strips, normalises,
  repairs or reorders characters (only the documented trimming of spaces and
  tabs and the `\` escape). Validation is only the reader's
  `parseContentText`, with no copy of limits or patterns (AC2). No change to
  `apps/reader/src/**`. Tests: a bidi control in a verse `[label]` and in a
  `flag:` label, and a lone surrogate (passed as a JS string to the
  `convert` API, since strict UTF-8 input can't carry one), are each
  reported with the reader's detail on the right line.
- **C9 Isolation.** The boundaries test, as planned, plus: `tools/` never
  imports `node:child_process`, `node:worker_threads`, `node:vm`,
  `node:http(s)`, `node:net`, `node:tls`, `node:dgram`, `undici`, and never
  uses `fetch`, `eval`, `new Function` or dynamic `import(`; `src/` and
  `server/` never import `tools/`. `dist-tools` is in `.gitignore`,
  `.prettierignore`, the ESLint ignores **and `.dockerignore`** (L5). The
  `Dockerfile` and the `build` script are unchanged. No change to any
  `package.json` dependency list or `pnpm-lock.yaml`.
- **C10 Working directory.** `INIT_CWD` is used only when it is an absolute
  path (`path.isAbsolute`); otherwise `process.cwd()`. Test both.

Advisory (author's choice, not required): L4 warning on control characters
in text values.

## What I will check in code mode

- gitleaks over the PR commits, semgrep on the changed files, `pnpm audit`
  (no dependency change expected; any lockfile change is a finding unless
  justified).
- `cli.ts`: the bounded reader (C1), the write paths and cleanup (C2, C3),
  the identity check (C4), the stderr sanitiser and that no
  `console.error`/`process.stderr.write` bypasses it (C5), `INIT_CWD` (C10),
  `parseArgs` with `strict: true`.
- `syntax.ts` / `convert.ts`: regexes, `Map` use, fixed-key literals, no
  character changes beyond trimming, only `../../src/content/` imports (C6,
  C7, C8).
- The boundaries test asserts what C9 lists; `.dockerignore`, `.gitignore`,
  `.prettierignore` and ESLint ignores include `dist-tools`; `Dockerfile`
  and `apps/reader/src/**` untouched; sample fingerprints unchanged (AC16).
- The tests named in C1, C3-C8 and C10 exist and assert what they claim.
