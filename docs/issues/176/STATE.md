# State: #176 feat(reader): free Hebrew and Latin fonts, self-hosted or Google Fonts
- Path: full
- Phase: architecture
- Branch: feat/176-reader-fonts
- PR: #178
- Plan approved by user: no
- Security-sensitive: yes
- Review rounds: 0
- Last updated by: security
## Model log
- pm grooming: sonnet (default) → DONE
- designer design: opus (NEXT_MODEL) → DONE
- architect plan: opus (NEXT_MODEL) → DONE
- security plan: opus (rule) → PASS
## Gate 1 decisions
- Weights: regular (400) + bold (700) only, no italic, for reading text and UI.
- Size budget: ~300 KB total for all bundled font files, subset to Hebrew + Latin.
- Niqqud (U+05B0-U+05C7) required; cantillation (U+0591-U+05AF) nice-to-have; sample books use neither.
- Fonts free/open (SIL OFL preferred), self-hostable and on Google Fonts; self-hosted default, Google Fonts opt-in by env variable (architect: config/CSP).
## Font choice (user, before Gate 2)
- Pairing A: Noto Serif Hebrew (reading) + Noto Sans Hebrew (UI). Pairing B was requested first, then withdrawn by the user.
- Architect coverage check (google/fonts 4662aa0, instanced 400/700, subset): niqqud U+05B0-05C7 24/24 and cantillation U+0591-05AF 31/31 in both families; GPOS mark/mkmk present; est. ~82 KB total.
## Open questions
- Gate 2: accept ADR 0034 (READER_FONTS=self|google|system, default self; runtime; server-rendered links; committed pre-subset WOFF2 via pinned Docker tool; OFL served at /fonts/<slug>/OFL.txt; 300 KiB test).
- Gate 2: keep the `system` value? Keep the google-mode preconnect link?
## Deviations from plan
- none
