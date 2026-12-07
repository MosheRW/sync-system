# State: #177 feat: reader loads books and fonts from a host-mounted folder
- Path: full
- Phase: implementation
- Branch: feat/177-reader-host-resources
- PR: #179 (draft, base feat/176-reader-fonts)
- Plan approved by user: yes
- Security-sensitive: yes
- Review rounds: 0
- Last updated by: engineer
## Model log
- pm grooming: sonnet (default) → DONE
- architect plan: opus (NEXT_MODEL) → DONE
- security plan: opus (rule) → PASS
## Gate 1 decisions (user)
1. Default merge mode: `add`.
2. Layout: one mount `/resources` with `books/` and `fonts/` subfolders.
3. `add`-mode ID collision: mounted overrides bundled, with a log line.
4. Host changes picked up on container restart only (no live reload).
5. Limits: 5 MiB per book, max 500 books; 2 MiB per font, max 20 fonts.
6. Fonts: woff2 only; display name from the file name.
7. Rejected files: server log plus a count on the health output.
8. Library index: built by the server at startup, served at runtime, merged with the build-time index.
## Gate 2 decisions (user, 2026-12-07)
- ADR 0035 accepted: A1, B1, C1, D1, E1, and F2 (refuse every symlink) instead of the recommended F1.
- Q2 role settings READER_FONT_UI / READER_FONT_READING, replace by family name; Q3 totals 64/16 MiB if the S4 smoke peak stays < ~200 MiB, else 32 MiB books; Q4 `Family_Name-700.woff2`; Q5 /health counts only when mounted; Q7 replace + missing folder = Startup error; Q8 system mode ignores mounted fonts; Q9 production server only.
- Security controls S1-S11 are part of the plan.
## Open questions
- Gate 2 questions 1-9 in architecture.md section 13 (ADR 0035, font roles, total caps, font file names, /health shape, symlinks, replace with missing folder, system mode, dev/preview).
- Security plan review PASS (0 critical, 0 high, 3 medium, 7 low): required controls S1-S11 in security.md become part of the plan; security recommends F2 for Q6 (F1 acceptable with S1/S2) and accepts 64/16 MiB totals for Q3 if the S4 memory smoke stays under ~200 MiB peak RSS.
## Deviations from plan
- Stacked on feat/176-reader-fonts (depends on #176). Builds on ADR 0034 and #176 security controls C1-C15 as #176 finally lands.
