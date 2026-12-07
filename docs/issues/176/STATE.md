# State: #176 feat(reader): free Hebrew and Latin fonts, self-hosted or Google Fonts
- Path: full
- Phase: design
- Branch: feat/176-reader-fonts
- PR: none
- Plan approved by user: no
- Security-sensitive: no
- Review rounds: 0
- Last updated by: designer
## Model log
- pm grooming: sonnet (default) → DONE
- designer design: opus (NEXT_MODEL) → DONE
## Gate 1 decisions
- Weights: regular (400) + bold (700) only, no italic, for reading text and UI.
- Size budget: ~300 KB total for all bundled font files, subset to Hebrew + Latin.
- Niqqud (U+05B0-U+05C7) required; cantillation (U+0591-U+05AF) nice-to-have; sample books use neither.
- Fonts free/open (SIL OFL preferred), self-hostable and on Google Fonts; self-hosted default, Google Fonts opt-in by env variable (architect: config/CSP).
## Open questions
- Font choice (reading vs UI): designer proposes pairing A (Noto Serif Hebrew + Noto Sans Hebrew) in design.md section 4; user picks at Gate 2.
- Env variable name/values and build- vs run-time source: architect.
## Deviations from plan
- none
