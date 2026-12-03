# State: #125 feat(reader): authoring aid for verse texts
- Path: full
- Phase: validation
- Branch: feat/125-verse-authoring-aid
- PR: #168 (ready, base feat/124-repeat-counter)
- Plan approved by user: yes
- Security-sensitive: no
- Review rounds: 2
- QA verdict (round 1): PASS (16/16 criteria met; lint, reader typecheck,
  1629 reader tests, reader and tools builds pass locally; CLI exercised by
  hand; all 11 commits signed)
- Round 2 (fix, LOW advisories folded in by orchestrator decision): flag
  labels refuse U+2066-2069; the tool boundary scan also catches bare
  `import 'x'`, `require(` and `createRequire`; input cap lowered to 1 MiB;
  failed-write cleanup tested; a duplicated trailing `---` reported once.
  Lint, reader typecheck (incl. tools), 1703 reader tests, reader and tools
  builds pass locally.
- QA verdict (round 2): PASS (all 5 round-2 fixes verified; lint, reader
  typecheck incl. tools, 1703 reader tests, reader and tools builds pass
  locally; CLI checked by hand on a duplicated `---` and a 1 MiB + 1 byte
  input; the writeChunk hook doesn't change normal writes; all 18 commits
  signed)
- Last updated by: qa
## Model log
- pm grooming: sonnet (default) → DONE
- architect plan: opus (pm NEXT_MODEL) → DONE
- security plan: opus (rule: orchestrator judgment) → PASS
- engineer implement: opus (Implementer model) → DONE
- qa round 1: opus (engineer NEXT_MODEL) → PASS
- engineer fix: opus (rule) → DONE
- qa round 2: opus (rule: round 2+) → PASS
## Gate 1
- Approved by the user 2026-12-03: all pm recommendations in spec.md accepted.
  Q1 CLI only, converter a pure reusable module; Q2 `--out` file or stdout, no
  clipboard; Q3 line-based syntax, exact spelling by the architect; Q4 validate
  with the reader's `parseContentText`, no schema copy; Q5 include the repeat
  marker, contract with #124: optional verse attribute `repeat`, integer
  2-1000, in schema v2; Q6 dir/lang from the header, never inferred, warn on
  he + ltr; Q7 v1 scope per spec; Q8 `apps/reader/tools/`.
- No design step: CLI only, no app UI (orchestrator decision).
## Gate 2
- Approved by the user 2026-12-03: the plan as written (no ADRs).
- Security required controls C1-C10 (security.md) are mandatory; L1-L3 and L5
  fixed as the controls specify.
- L4 accepted: a warning (stderr, exit 0, sanitised per C5) when heading,
  instruction or verse text (and parts) holds a control character; the text
  is neither refused nor altered.
- `repeat` contract from #124 (ADR 0032): optional verse-only `repeat`,
  integer 2-1000, at most 256 counted verses per file, schema v2. Checked
  against `schema-v2.ts` after merging `origin/feat/124-repeat-counter`
  (352dcaa): matches.
## Open questions
- none (the plan depends on #124 adding `repeat` to schema v2; see architecture.md section 2)
## Deviations from plan
- Stacked on #124 (branch feat/124-repeat-counter) which is stacked on #123 (PR #130); merge bottom-up. `origin/feat/124-repeat-counter` did not exist at grooming time, so the branch was cut from `origin/feat/123-verse-display`; the orchestrator merges #124's branch in later.
- Architect merged origin/feat/124-repeat-counter (spec only at the time) and the newer origin/feat/123-verse-display into this branch before planning.
- Engineer merged `origin/feat/124-repeat-counter` twice (db5ff68 before
  chunk 1, b8e3d02 before chunk 4, which brought #124's `repeat` field).
- Memory bound for a cap-sized input (C7; the cap was 16 MiB until review
  round 2, now 1 MiB): `syntax.ts` keeps at most one page
  more than `CONTENT_LIMITS_V2.pages` and one block more than
  `blocksPerPage` per page (the reader's own constants, imported, not
  copied), so the reader still reports its own `too-many` error; and it
  stores at most 100 errors and 100 warnings, then "and N more". Serialising
  is wrapped so an engine string-length failure is an error, not a crash.
  A valid worst-case 16 MiB book (5M blocks) converted in about 13 s, the
  reader parser's own cost; review round 2 lowered the input cap to 1 MiB
  (security advisory), so that worst case is now about 1/16 of it.
- Format details the plan left open: a header line whose key holds a space is
  reported as the missing blank line; a body line starting with `---` that
  is not exactly `---` is an error (escape with `\`); `#`/`>` must be
  followed by a space or tab; a `[label]` must be followed by a space.
- CLI extras: short options `-o`, `-f`, `-h`, a `--help` (usage on stdout,
  exit 0), and a `<input>: wrote <path>` line on stderr after writing a file.
- The `author-cli` tests check C3's cleanup on a failed rename through an
  injectable `rename` in the exported `replaceFile`, and on a failed write
  (disk full) through an injectable `CliIo.writeChunk` (review round 2).
