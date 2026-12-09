# State: #190 feat(reader): repeat counter for a whole section, not only a verse
- Path: full
- Phase: architecture
- Branch: feat/190-reader-section-repeat
- PR: #193 (draft, base `feat/184-reader-linked-notes`)
- Plan approved by user: no
- Security-sensitive: yes (new nested `section` structure in untrusted v3 content; position decoder length now covers sections; see architecture.md 11)
- Review rounds: 0
- Last updated by: security
- Stack: #183 (bottom) → #186 → #184 → #190; merge bottom-up. Stacked on #184.
## Model log
- pm grooming: sonnet (default) → DONE
- architect architecture: opus (default) → DONE (ADR 0040 Proposed; recommends engineer on opus)
- security plan: opus (rule) → PASS (0 critical, 0 high, 1 medium M1, 3 low L1-L3; required controls S1-S14 in security.md)
## Gate 1 decisions (user, 2026-12-09)
- Counted section = a wrapper block (`section` with `repeat` and its own `blocks`); cannot cross pages; ADR decides details.
- A verse with its own `repeat` inside a counted section is forbidden (validator error).
- `when` only on the wrapper; a hidden section shows no badge but keeps its ordinal slot.
- Badge at the end of the section (designer confirmed, design 4.2); accessible name = optional `label`, else first heading, else "section n"; one shared ordinal space and `counts` array with verse counts, document order; one shared cap of 256 counted items (ADR 0032).
- Badge behaviour as #124 (+1 per tap, stops at N, done, Reset; solo and group; leader-only counting; late joiners see counts).
- Downstream need (Hanukca #5): one page with two counted sections of N=7; invented example text only.
## Open questions
- Gate 2: ADR 0040 choices A1 (label 1-80), B1, C1, D1, E1, F1.
- Design defaults O1-O4 (design.md 11), non-blocking: fallback word "section"/"קטע" vs flags control "Sections"; no jump back after a tap; hanging boundary rule; reserved Reset slot.
## Deviations from plan
- Design 6.1: the section group is named with `aria-label` (same computed, truncated name) instead of `aria-labelledby` the heading (architecture.md 2); Gate 2 may veto.
