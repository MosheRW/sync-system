# State: #123 feat(reader): display verses (content schema v2)
- Path: full
- Phase: validation
- Branch: feat/123-verse-display
- PR: #130
- Plan approved by user: yes
- Security-sensitive: yes
- Review rounds: 1
- Last updated by: qa
- QA verdict: PASS (round 1, review comment on PR #130)
## Model log
- pm groom: sonnet (default) → DONE
- pm gate1-update: sonnet (default) → DONE
- designer design: opus (rule: no existing pattern for flag control) → DONE
- architect plan: opus (default) → DONE
- security plan: opus (rule) → PASS
- engineer continue: opus (rule) → DONE (housekeeping: ADR renumbered to 0028, origin/main merged; chunks 3-11 done; reader lint, typecheck, 1325 tests, build and 17 e2e pass)
- qa validate (round 1): opus (orchestrator: NEXT_MODEL) → PASS (lint, typecheck, 1325 tests, build, 17 e2e; 24/24 ACs, AC24 screen-reader pass and Safari scroll anchoring left as manual checks; unsigned 1fd77ed, d5f4bc5 listed)
## Open questions
- Engineer: the shared stash entry f4c5721 ("chunk3-wip") was not dropped: besides
  the chunk 3 work it holds untracked `deploy/compose.yaml`, `deploy/nginx.conf`
  and a `.gitignore` line that are not part of #123; left for their owner.
- Resolved by d5f4bc5 (QA): `architecture.md` section 9 still described the sample as first
  planned; the sample follows the Gate 2 deviation above. Edit it or leave it?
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
- Engineer: the sheet's storage line reads "Remembered on this device. Hide
  all clears it." while choices are being saved, and `flagsNotSaved` in its
  place when storage is missing or a write fails (one storage line is always
  shown; saying "remembered" when nothing is saved would be wrong).
- Engineer: `Dialog` sets `data-dialog-variant`, so the group style for a
  danger button inside a centred dialog still applies after the CSS split.
- Engineer: `data-block-index` sits on each block element itself (no wrapper),
  so the verse-run spacing selectors keep working.
- Engineer: the flag store checks a write by reading it back (the guard
  swallows storage errors); the read cap is 4 KiB as security C10 states.
- Engineer: the notice's Show "<label>" button has a plain `aria-label`
  (Chromium pads the isolated label with spaces in the computed name).
- Engineer: in the sample, the two-part verse whose part A ends in "?" is
  Psalm 121:1-2 in Hebrew (question and answer); KJV Psalm 23 has no question.
  Psalm 121:6 is under `morning` and 121:7 under `evening`; pages 5-6 use
  Psalm 136:7-9 for the all-hidden notice cases.
- Engineer: `e2e/trusted-types.spec.ts` lists the new sample (it checks every
  bundled book); the README drift test also checks the v2 limits, vector and
  flag key.

