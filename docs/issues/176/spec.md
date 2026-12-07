# Spec: #176 feat(reader): free Hebrew and Latin fonts, self-hosted or Google Fonts

Issue: https://github.com/MosheRW/sync-system/issues/176

## Problem / motivation
The reader renders text with the system UI font stack and no web fonts (ADR 0002, decision D5). Rendering differs per OS and looks generic, especially for Hebrew. The user wants more appealing, free fonts that cover both Hebrew and Latin, without weakening the reader's strict CSP (ADR 0006) or its offline behaviour.

## Decisions already made (by the user)
- Fonts must be free / open-license (e.g. SIL OFL) and cover **both Hebrew and Latin**. The reader has `en` and `he` UIs and renders RTL, LTR and mixed-direction content.
- Delivery supports **both** modes:
  - **Self-hosted (default):** font files bundled in the reader build/image. Works fully offline, with zero third-party requests.
  - **Google Fonts:** an operator-configurable option (env variable in the style of the existing `READER_*` variables) switches to loading from Google Fonts.
- This supersedes the "system font stack, no web fonts" part of ADR 0002. The architect proposes a new ADR (next free number per `docs/conventions.md`: 0034).
- The concrete font choice (reading text vs UI) is proposed by the designer and picked by the user.
- Context: the reader runs under a strict CSP (ADR 0006) and Trusted Types. Google mode needs CSP changes (`font-src` / `style-src`) **only when enabled**.
- Consider performance (`font-display`, subsetting, file size) and a system-font fallback if fonts fail to load.
- The font-loading design must stay compatible with a future follow-up that loads extra fonts and book content from a host-mounted folder.

## User stories
- As a reader user, I want a more appealing typeface for Hebrew and Latin text, so that the app feels polished and text is pleasant to read.
- As a reader user, I want consistent rendering on every OS, so that the app looks the same on any device.
- As an operator, I want fonts bundled in the image by default, so that the reader works offline and makes no third-party requests.
- As an operator, I want to switch to Google Fonts with one setting, so that I can use Google's delivery when my deployment allows it.
- As a security-minded operator, I want the CSP to stay strict by default and loosen only for the Google mode, so that enabling it is an explicit choice.

## Acceptance criteria
- [ ] Every chosen font is free/open-licensed (e.g. SIL OFL); license names and texts are recorded in the repo (docs and bundled license files).
- [ ] Chosen font(s) cover Hebrew and Latin glyphs, including Hebrew niqqud/cantillation if the content uses them (designer to confirm).
- [ ] Default mode (self-hosted): font files are served by the reader itself (build output and the reader image); no network request goes to any third-party host (verified by a test or check on served assets/CSS).
- [ ] Default mode works fully offline (verified in a test with external network blocked).
- [ ] A new `READER_*` env variable selects the font source (self-hosted default, Google Fonts opt-in); invalid values follow the existing unknown/invalid configuration handling (ADR 0015 and the reader config pattern) and are documented.
- [ ] In Google mode, fonts load from Google Fonts and the CSP delivered by the reader permits exactly the needed `font-src` / `style-src` origins, and only in this mode.
- [ ] In self-hosted mode the CSP is unchanged from today (no new third-party origins); Trusted Types remains enforced in both modes with no new violations.
- [ ] Font loading uses `font-display` so text is visible while fonts load (no invisible text), and fonts are subset/limited (Hebrew + Latin, only needed weights/styles) with the bundled size documented.
- [ ] If fonts fail to load (blocked, offline in Google mode, error), the UI falls back to a system font stack that renders Hebrew and Latin correctly, with no layout break.
- [ ] RTL, LTR and mixed-direction content render correctly with the new fonts in both `en` and `he` UIs.
- [ ] A new ADR (0034) records the font choice and delivery modes, supersedes the font part of ADR 0002, and is accepted at Gate 2; `docs/conventions.md` is updated.
- [ ] Font loading design does not hard-code the font source list, so a future host-mounted extra-fonts folder can be added without redesign (documented in the ADR).
- [ ] Reader documentation (env variables, CSP, offline behaviour) and the reader changelog are updated.
- [ ] Existing reader tests and checks pass; new tests cover both modes and the fallback.

## Out of scope
- Loading extra fonts or book content from a host-mounted folder (separate follow-up issue, to be created later).
- Fonts for apps other than `apps/reader`.
- Non-Hebrew/Latin scripts (e.g. Arabic).
- User-selectable fonts or per-user font settings in the UI.
- Changes to the content schema.

## Open questions
1. Which fonts for reading text vs UI (designer proposes candidates, user picks)?
2. Env variable name and values (architect proposes, e.g. `READER_FONTS=self|google`)?
3. Is the font source a build-time or runtime setting (config injected into `index.html`, as in ADR 0005, suggests runtime)? Architect decides.
4. Which weights/styles are needed, and what is the acceptable total bundled font size budget?
5. Does book content use niqqud/cantillation marks that the font must support?
