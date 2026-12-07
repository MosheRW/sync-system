# State: #176 feat(reader): free Hebrew and Latin fonts, self-hosted or Google Fonts
- Path: full
- Phase: validation
- Branch: feat/176-reader-fonts
- PR: #178
- Plan approved by user: yes
- Security-sensitive: yes
- Review rounds: 1
- Last updated by: qa
- QA verdict: PASS (round 1, 2026-12-07)
## Model log
- pm grooming: sonnet (default) → DONE
- designer design: opus (NEXT_MODEL) → DONE
- architect plan: opus (NEXT_MODEL) → DONE
- security plan: opus (rule) → PASS
- engineer implement: opus (rule: security-sensitive, Implementer model) → DONE
- qa validate: opus (NEXT_MODEL) → PASS (round 1: lint, typecheck, test, build, e2e 28/28, compose config pass; 14/14 AC met; reader image build blocked locally by docker.io 401; 3 non-blocking notes)
## Gate 1 decisions
- Weights: regular (400) + bold (700) only, no italic, for reading text and UI.
- Size budget: ~300 KB total for all bundled font files, subset to Hebrew + Latin.
- Niqqud (U+05B0-U+05C7) required; cantillation (U+0591-U+05AF) nice-to-have; sample books use neither.
- Fonts free/open (SIL OFL preferred), self-hostable and on Google Fonts; self-hosted default, Google Fonts opt-in by env variable (architect: config/CSP).
## Font choice (user, before Gate 2)
- Pairing A: Noto Serif Hebrew (reading) + Noto Sans Hebrew (UI). Pairing B was requested first, then withdrawn by the user.
- Architect coverage check (google/fonts 4662aa0, instanced 400/700, subset): niqqud U+05B0-05C7 24/24 and cantillation U+0591-05AF 31/31 in both families; GPOS mark/mkmk present; est. ~82 KB total.
## Gate 2 decisions (2026-12-07)
- ADR 0034 accepted as recommended (1a, 2a, 3a, 4a, 5a, pairing A).
- Keep `READER_FONTS=system`; keep the `preconnect` to fonts.gstatic.com in google mode.
- Add the sample `samples/pointed-he`.
- Accept the deviation from design 5.1 (family names from the manifest-driven served stylesheet; tokens.css has `--font-fallback` only).
## Implementation evidence
- Real WOFF2 sizes (bytes): serif 400/700 hebrew 7,340 / 7,612, latin 11,168 / 11,848; sans 400/700 hebrew 6,520 / 6,532, latin 10,044 / 10,060. Total 71,124 (budget 307,200).
- C10: `pnpm --filter @mosherw/sync-system-reader fonts --check` from a clean temp dir: `--check: all 10 files equal the committed hashes` (8 WOFF2 + 2 OFL.txt). Outputs are reproducible (fixed `SOURCE_DATE_EPOCH`; two runs gave identical hashes).
- Niqqud visual check (design 5.3): pointed-he pages at 100% (900 px) and 200% (DPR 2, 450 px) in the `he` UI: marks attached and positioned, no dotted circles on valid text, no collision between lines. No `--text-body-he-lh` / `--text-xl-he-lh` needed.
- Reader image not built locally: Docker Hub auth fails on this machine (`docker/dockerfile:1` and `node:24-alpine` pulls get 401); the Dockerfile change is the label only. The font tool image was built from `python:3.13-slim` pulled via `mirror.gcr.io` (same digest).
## Open questions
- none
## Deviations from plan
- `font-index.json` faces also carry `slug` and `hash` (16 hex), so the server rebuilds each `url()` path from validated parts and requires it to equal `path` (security C3).
- Architecture/coverage note said GPOS `mkmk` is present for Hebrew: in both sources `mkmk` only stacks marks on Latin combining marks (U+0300-030C, U+0326-0328), which neither subset contains, so the subsetter drops it. Hebrew niqqud and cantillation are placed by `mark`, which every `hebrew` file has; the test checks `mark` only.
- New package script `fonts` (`tsc -p tsconfig.tools.json && node dist-tools/tools/fonts/build-fonts.js`), like `author`, to run the tool.
- `test/boundaries.node.test.ts`: the authoring-aid "offline tool" checks now scan `tools/author` only (the font tool needs network and Docker by design); the "never imported by the app or server" check still covers all of `tools/`.
- `docs/startup-errors.md` rows and the README `READER_FONTS` table row landed with chunks 6 and 7, because the doc-driven tests (`startup-errors-doc`, `readme`) require them in the same commit.
- `apps/sync-server/test/repo-hygiene.test.ts` expects `GPL-3.0-only AND OFL-1.1` on the reader Dockerfile (it checks both images' labels).
- Dev and preview: `readerLibrary` gets an optional `fontsDir` and uses `devFonts`/`fontAssetsMiddleware` from `plugins/fonts.ts` (exact-key, in-memory); `readerFonts` only emits the build output.
- Security L3 (path-restricted `style-src https://fonts.googleapis.com/css2`) not adopted: optional, and the user accepted ADR 0034's CSP text as written.
