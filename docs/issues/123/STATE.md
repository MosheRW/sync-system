# State: #123 feat(reader): display verses (content schema v2)
- Path: full
- Phase: implementation
- Branch: feat/123-verse-display
- PR: #130
- Plan approved by user: yes
- Security-sensitive: yes
- Review rounds: 0
- Last updated by: engineer
## Model log
- pm groom: sonnet (default) → DONE
- pm gate1-update: sonnet (default) → DONE
- designer design: opus (rule: no existing pattern for flag control) → DONE
- architect plan: opus (default) → DONE
- security plan: opus (rule) → PASS
## Open questions
- Gate 1: none (resolved)
- Design U1: resolved 2026-11-30 by the user: no marker on partly hidden pages
- Design U2: resolved 2026-11-30 by the user: justify verses at every width
- Gate 2: resolved 2026-11-30 by the user: plan approved; ADR 0028 (A1/B1/C1/D1) and ADR 0027 (`localStorage`) accepted; v2 limits accepted as written
## Deviations from plan
- Gate 2 (user): the sample book (architecture section 9) has no Hanukkah
  content. It uses public-domain Psalms (23, 121, 136; 136 as the two-part
  example with its refrain) and KJV Psalm 23 for the LTR page, with neutral
  flags `morning` ("בוקר") and `evening` ("ערב"). Every feature the plan's
  sample covered is kept.
- Gate 2 (user, security L6): the What-to-show sheet has an always-shown line
  "Remembered on this device. Hide all clears it." (en/he key
  `flagsRemembered`).
- Gate 2 (user, security L4): verse `label` and flag `label` refuse bidi
  control characters (U+061C, U+200E, U+200F, U+202A-U+202E, U+2066-U+2069)
  as `invalid-text`; README limits note.
- Gate 2 (user, security L1-L3): cross-reference checks run only after a
  successful parse; per-type refinements guard types; per-type rules and
  `when` <= 32 checked before lookup; `Object.hasOwn`/`Map`/`switch` lookups
  in `parse.ts`.
- Gate 2 (user, security L5): accepted as is, recorded in ADR 0027.
- Housekeeping (engineer continue): the schema ADR was renumbered from 0026
  to 0028, since `main` already has `0026-workflow-yaml-parser.md`; every
  reference on this branch follows. Chunk 1 was committed as "accept 0026"
  before the rename.
