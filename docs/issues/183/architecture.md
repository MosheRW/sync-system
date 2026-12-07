# Architecture: #183 feat(reader): display verses with the hadlakat-nerot spacing and layout

Inputs: [`spec.md`](spec.md) (Gate 1, 2026-12-08), [`design.md`](design.md)
(D1-D5, user decisions 2026-12-08), [`STATE.md`](STATE.md),
`docs/conventions.md`, ADRs 0002, 0004, 0006, 0027, 0028, 0032, 0034.
Reference app MosheRW/hanukca read only (values checked: `max-width: 567px`,
`word-spacing: 0.5vmin`, `text-align-last: justify`, `3vh` gaps, `150%` /
`100%` below 430px).

Stack: **#183 (this, bottom) -> #186 -> #184**; merge bottom-up.

## 1. Repo layout

- Layout: **monorepo** (pnpm workspace `apps/*`, `packages/*`;
  `git submodule status` empty; no turbo/nx). One issue, one branch, one PR.
- Touched: `apps/reader` only (default branch `main`). Checks: `pnpm lint`,
  `pnpm typecheck`, `pnpm test`, `pnpm build`, then
  `pnpm --filter @mosherw/sync-system-reader test:e2e`.
- Not touched: `packages/*` (protocol, client, react), `apps/sync-server`,
  compose files, Dockerfiles, CSP. No linked issues in other repos.

## 2. Decisions

| ADR | Topic | Recommendation |
|---|---|---|
| [0036](../../decisions/0036-content-schema-v3-layout-and-theme-setting.md) (Proposed) | Opt-in mechanism, v3 shape, value name, v3 life cycle across the stack, theme storage, no-flash script, dark tokens | A1 v3 content field; B1 `layout: "standard" \| "spread"` at document/page/block (verse, paragraph, heading), closest wins; C1 name `"spread"`; D1 v3 stays open until the first reader release after #184 (no reader release between the #183 and #184 merges); E1 `localStorage` `reader:v1:theme` = `light`\|`dark`, absent = system; F1 same-origin classic `/theme-init.js` in `<head>`; G1 duplicated dark token block guarded by a test |

**Gate 1 check (D1 of the design):** a reader-side setting cannot carry the
opt-in. A deployment env list or a per-device toggle is book-level at most,
is not part of the book (a `?src` book, another deployment or another group
member would differ) and cannot express the page/block placement rules
Gate 1 asked for. So #183 introduces **content schema v3**, designed so
#186 (ADR 0037) and #184 (ADR 0038) extend it (section 5.3).

Design decisions resolved in this plan (no further ADR):

- **D1** opt-in: ADR 0036 A-D. Chrome (banner) and column follow the
  **document** value only; the page gap follows the effective **page**
  value; text rows a-c and f follow the effective **block** value.
- **D2** theme storage: ADR 0036 E1. Device-wide. The `tokens.css` header
  comment is updated; ADR 0002 is not edited (accepted), conventions point
  to 0036.
- **D3** short-last-line measurement: section 4.4.
- **D4** no flash: ADR 0036 F1.
- **D5** tokens live in `tokens.css` (one place, the media query for row c
  in one spot).

## 3. Approach

Everything new is display-only and local:

1. **Schema v3** = v2 + `layout`. A new `schema-v3.ts` builds its zod
   structure from the v2 field definitions (exported from `schema-v2.ts`
   without changing v2), adds `layout`, and runs the v2 rule pass with a v3
   allowed-fields map. `parse.ts` dispatches `version === 3`.
   `SUPPORTED_SCHEMA` becomes `[1, 3]`.
2. **Effective layout** helpers in `direction/effective.ts`
   (`documentLayout`, `pageLayout`, `blockLayout`) and a spread-aware
   `effectiveJustify` (spread block: on unless an explicit `justify: false`
   is closest).
3. **CSS** by one class per level, all values from new tokens in
   `tokens.css`. Standard books get no new class, so their output is
   unchanged. Gaps become custom properties with today's values as the
   fallback (`var(--page-block-gap, var(--space-4))`), so the standard
   rules compute to exactly the same values.
4. **Short last line**: a layout hook measures each justified element's
   last line with a `Range` while it is start-aligned and turns full
   justify on only when the last line is at least 50% of the line box.
   Alignment never changes line breaks, so heights and scroll never move.
5. **Banner**: `ReaderHeader` gets a `banner` variant (grid, two centred
   lines) used when the document layout is spread; line 2 is the first
   visible heading block of the current page.
6. **Theme**: a `ThemeProvider` at the app root owns the setting (guarded
   store, `data-theme` on `<html>`); `ThemeToggle` sits in **every**
   reading header; `/theme-init.js` applies the stored theme before first
   paint.

Rejected (briefly): a reader-side setting (see section 2); a separate
`Spread.module.css` that styles other modules' classes (CSS-module class
names are file-local, so the rules go next to the classes they change, with
custom properties carrying the values); measuring the last line after a
`requestAnimationFrame` (paints once stretched first: a visible jump);
`light-dark()` (needs Safari 17.5+, ADR 0036 G2); putting the theme in
React state only (flashes, ADR 0036 F2).

## 4. Rendering details

### 4.1 Where each row applies

| Row | Condition | Element | Change |
|---|---|---|---|
| a | block layout spread, `effectiveJustify` true; verse (`text` or each half of `parts`) and paragraph | the text element | `text-align: justify; text-justify: inter-word; hyphens: manual; text-align-last: start`, and `text-align-last: justify` when `data-last-line="fill"` (4.4) |
| b | block layout spread; verse and paragraph | same | `word-spacing: var(--spread-word-spacing)` |
| c | block layout spread; verse, paragraph, heading | same | `font-size: calc(var(--text-body) * var(--spread-scale))` (heading `--text-xl`); instruction and repeat counter unchanged |
| d | page layout spread | `.page` | sets `--page-block-gap: var(--spread-block-gap)` and `--verse-run-gap: calc(var(--spread-block-gap) / 3)` |
| e | document layout spread | `.article` | `max-inline-size: calc(var(--measure-spread) + 2 * var(--spread-pad)); padding-inline: var(--spread-pad)` at every width (rule placed after the 640px media block so it wins) |
| f | block layout spread, verse with `parts` | the verse text span | flex row, wrap, `space-between`, `column-gap: var(--spread-word-spacing)`; items **[label + A + separator]** and **[B]**; open quote on A's item, close quote on B's item (design 4.6) |
| g | document layout spread | header | banner variant (4.5) |
| theme | always | header | `ThemeToggle` |

Headings and instruction lines are never justified. `dir`, `lang`, quote
glyphs by `:lang`, line heights (`--text-body-lh`, Arabic `--text-body-ar-lh`)
are unchanged; all text rules use logical properties.

### 4.2 Tokens (`tokens.css`, design section 10 renamed per ADR 0036 C)

| Token | Value |
|---|---|
| `--measure-spread` | `35.4375rem` |
| `--spread-pad` | `4vw` |
| `--spread-word-spacing` | `0.5vmin` |
| `--spread-scale` | `1`; `1.5` in `@media (min-width: 430px)` |
| `--spread-block-gap` | `clamp(var(--space-2), 3vh, var(--space-12))` |
| `LAST_LINE_MIN_FILL` (JS constant, `layout/last-line.ts`) | `0.5` |

### 4.3 Standard-book invariance

- `ReadingScreen.module.css`: `.page > * + *` uses
  `var(--page-block-gap, var(--space-4))`; `Verses.module.css` verse-run
  rules use `var(--verse-run-gap, var(--space-2))`. Neither property is set
  outside spread pages, so computed values are unchanged.
- No spread class, no `data-last-line`, no new wrapper element in a v1/v2
  book or a v3 book without `layout`. The existing `justify` class keeps
  `text-align-last: start` there. The parts markup changes only under the
  spread class (the quote pseudo-elements move only there).

### 4.4 Short last line (design 4.1, D3)

- `src/layout/last-line.ts` (pure): `lastLineFill(rects, lineBoxInlineSize)`
  takes the client rects of an element's text and returns the last line's
  width ratio: rects grouped into lines by their block-axis position (a
  rect belongs to the last line when its bottom is within half a line of
  the last rect's bottom), width = max inline end - min inline start of that
  line. `decideLastLine(ratio) -> 'fill' | 'start'` against
  `LAST_LINE_MIN_FILL`. A one-line element is its own last line. One word
  can not be stretched by `text-justify: inter-word`, so it stays at the
  start side either way.
- `src/layout/use-last-line-fit.ts` (hook, used by `ReadingScreen` for
  spread documents and for v3 books with any spread page or block):
  1. Targets: `article [data-justify-target]` (set by `VerseBlock`,
     `ContentBlock` on the spread-justified elements; each half of a parts
     verse is its own target).
  2. One pass, batched: **write** remove `data-last-line` from every target
     (all start-aligned), **read** `Range.selectNodeContents(target)
     .getClientRects()` and the target's content-box inline size for all,
     **write** `data-last-line="fill"` where the ratio >= 0.5. Two forced
     layouts per pass, O(text nodes) on the page; pages hold at most 1000
     blocks.
  3. Runs in `useLayoutEffect` after every render that changes the page
     (page index, `nudge` key, shown flags), in a `ResizeObserver` callback
     on the article (inline size only), and on `document.fonts`
     `loadingdone` and `document.fonts.ready`. All are before the next
     paint, so the reader never sees a stretched-then-collapsed line.
  4. Default before any pass is `start` (no attribute). Alignment does not
     change line breaks or heights, so the #123 scroll anchoring (D5) is
     unaffected and no scroll correction is needed.
  5. In jsdom (no layout) rects are empty: nothing is set (start), so
     component tests stay deterministic; the browser test covers real
     layout.
- Code reads elements only by the data attribute and never builds a
  selector from file text (#123 security C9).

### 4.5 Banner (design 5.1)

- `ReaderHeader` props gain `variant: 'standard' | 'banner'`,
  `section: { text: string; dir: Direction; lang?: string } | null`, and
  `themeSlot`.
- `ReadingScreen` computes `section` from
  `visibleBlocks(page, flags.on).find(b => (b.block.type ?? 'paragraph') === 'heading')`:
  its text with line breaks collapsed (the existing
  `/\s*[\r\n]+\s*/g -> ' '` rule), its effective `dir`/`lang`
  (`blockDir`, `effectiveLang`). None: `null`, line 2 not rendered.
- Banner variant grid (`.headerBanner`):
  `minmax(max-content, 1fr) minmax(0, max-content) minmax(max-content, 1fr)`;
  start cell counter, centre two `<p>` (title, section; each a `PlainText`
  `singleLine` in a `bdi` that ellipsises in its own direction), end cell
  theme, Sections, Group. DOM order counter, banner, theme, Sections, Group.
  Title absent: section uses line-1 style; both absent: empty centre cell.
- Not a live region; the page announcement is unchanged.

### 4.6 Theme (design 5.2, 6)

- `src/theme/theme-store.ts`: `THEME_KEY = 'reader:v1:theme'`;
  `type ThemeSetting = 'system' | 'light' | 'dark'`;
  `createThemeStore(storage: StorageLike | null)` with `read()` (exact
  `light`/`dark`, anything else removed and read as `system`, values longer
  than 16 characters removed unparsed), `write(setting)` (`system` removes
  the key; returns `false` when the write fails), `persistent`.
- `src/theme/theme-dom.ts`: `applyTheme(root: HTMLElement, setting)` sets or
  removes `data-theme`; only `setAttribute`/`removeAttribute` with a
  constant name and one of two constant values.
- `src/theme/ThemeProvider.tsx` + `use-theme.ts`: context with `setting`,
  `cycle()` (system -> light -> dark -> system); on change applies to
  `document.documentElement` and writes the store; listens to `storage`
  events for `THEME_KEY` so other tabs follow. Created once in `App.tsx`
  from the guarded `localStorage` that `main.tsx` already creates
  (`safeLocalStorage()`, passed as a new `themeStorage` prop).
- `src/components/ThemeToggle.tsx`: one icon-only `<button>` (44px target,
  inline SVG icons monitor/sun/moon with `currentColor`, no emoji),
  `aria-label` and `title` "Theme: {current}. Switch to {next}", no
  `aria-pressed`; a visually hidden `role="status"` that is empty on mount
  and gets "Theme: {new}" after a press. Rendered by `ReadingScreen` into
  `ReaderHeader`'s `themeSlot` for **every** book. Not on the library or
  status screens (the attribute applies there anyway).
- `apps/reader/public/theme-init.js`: classic script, no module syntax:

  ```js
  try {
    var t = window.localStorage.getItem('reader:v1:theme');
    if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
  } catch (e) {}
  ```

  `index.html` loads it with `<script src="/theme-init.js"></script>` as the
  first element after `<meta name="referrer">`, before `<!--reader-fonts-->`
  and Vite's stylesheet. It never writes or removes (the app does that).
- `tokens.css`: dark block selector becomes
  `@media (prefers-color-scheme: dark) { :root:not([data-theme='light']) { … } }`
  plus `:root[data-theme='dark'] { … same declarations … }`;
  `:root[data-theme='light'] { color-scheme: light; }`,
  `:root[data-theme='dark'] { color-scheme: dark; }`. No colour value
  changes. Header comment updated.

## 5. Contracts

### 5.1 Content schema v3 (ADR 0036 decision)

```ts
type Layout = 'standard' | 'spread';
ContentDocumentV3 = Omit<ContentDocumentV2, 'schemaVersion' | 'pages'> & {
  schemaVersion: 3; layout?: Layout; pages: PageV3[];
};
PageV3 = Omit<PageV2, 'blocks'> & { layout?: Layout; blocks: BlockV3[] };
TextBlockV3 = TextBlockV2 & { layout?: Layout };    // paragraph, heading
VerseBlockV3 = VerseBlockV2 & { layout?: Layout };
InstructionBlockV3 = InstructionBlockV2;            // `layout` refused (unknown-field)
```

- Validation: strict at every level (C4); `layout` is `z.enum(['standard',
  'spread'])`, no default/transform (fingerprint = hash of the file, C3).
  Unknown value: `invalid-value` "unknown layout \"x\"" via the existing
  `describeIssue` (add `['layout', 'layout']` to `FIELD_NAMES`). All v2 rules
  (per-type fields, `when` declared, flag IDs unique, parts not blank,
  `repeat` cap 256) run unchanged on v3. Limits: `CONTENT_LIMITS_V3 =
  CONTENT_LIMITS_V2` (no new caps).
- Errors: the existing `ContentError` kinds only. Supported range `[1, 3]`;
  a reader built with `[1, 2]` returns `schema-version-unsupported` for a v3
  file and `unsupported-schema` for v3 leader metadata (unchanged code
  paths).
- Fingerprint: unchanged algorithm; new `test/fixtures/fingerprint-vector-v3.json`.

### 5.2 Extension points for #186 and #184 (same v3)

- `schema-v2.ts` exports its field definitions (`blockFieldsV2`,
  `pageFieldsV2`, `documentFieldsV2`) and `checkV2Rules` takes an
  allowed-fields map (default: today's v2 map). v2 output and behaviour are
  unchanged (all v2 tests stay green).
- `schema-v3.ts` exports `blockFieldsV3` / `pageFieldsV3` /
  `documentFieldsV3`, `ALLOWED_FIELDS_V3`, and `checkV3Rules(doc, quote)`
  which runs `checkV2Rules` with the v3 map and then a v3 hook list.
  #186 adds a text-syntax check for its chosen fields to that hook list;
  #184 adds `notes` to `pageFieldsV3` and its cross-reference check. Each
  later ADR (0037, 0038) lists only its additions to v3.
- Renderer types: `Page = PageV3`, `Block = BlockV3`,
  `ContentDocument = V1 | V2 | V3` in `schema.ts`.

### 5.3 Group sync and #185 (`keepFinished`, ADR 0039 on PR #188)

- **No protocol, API or message change.** Page count and order do not
  depend on `layout` or theme.
- **#183 sends no `position.update` at all**: no new call to
  `updatePosition` (theme, layout, banner and the last-line pass are local
  and never reach the sync client). Therefore #185's rule ("an update
  without `keepFinished` clears every member's finished flag") is not
  affected by #183. A component test asserts the fake sync client records
  no `updatePosition` when the theme control is pressed and when a page of
  a spread book is shown (beyond the existing page-turn path).
- Members and leader see the layout of the same file (same fingerprint);
  the theme is per device and never sent.

## 6. Files

### Create

| Path | What |
|---|---|
| `docs/decisions/0036-content-schema-v3-layout-and-theme-setting.md` | ADR (this plan; Proposed) |
| `apps/reader/src/content/schema-v3.ts` | v3 structure + `checkV3Rules` + v3 types |
| `apps/reader/src/layout/last-line.ts` | pure last-line ratio and decision |
| `apps/reader/src/layout/use-last-line-fit.ts` | measurement hook (4.4) |
| `apps/reader/src/theme/theme-store.ts` | guarded, validated store for `reader:v1:theme` |
| `apps/reader/src/theme/theme-dom.ts` | `applyTheme` |
| `apps/reader/src/theme/ThemeProvider.tsx`, `use-theme.ts` | app-wide setting, cycle, cross-tab |
| `apps/reader/src/components/ThemeToggle.tsx` | 3-state button + status |
| `apps/reader/public/theme-init.js` | pre-paint classic script |
| `apps/reader/content/samples/layout-mixed.json` | v3 sample, `layout: "spread"`, **invented** Hebrew, English and Arabic text (no liturgical, Hanukkah or Sefaria text) |
| `apps/reader/test/content-schema-v3.test.ts`, `layout-effective.test.ts`, `last-line.test.ts`, `theme-store.test.ts`, `theme-init.node.test.ts`, `theme-toggle.test.tsx`, `spread-layout.test.tsx`, `reader-banner.test.tsx`, `tokens.node.test.ts` | unit/component tests (section 9) |
| `apps/reader/test/fixtures/fingerprint-vector-v3.json` | v3 vector |
| `apps/reader/e2e/layout.spec.ts` | browser test (section 9) |

### Modify

| Path | What |
|---|---|
| `apps/reader/src/content/schema-v2.ts` | export field definitions; `checkV2Rules` takes the allowed-fields map (default unchanged) |
| `apps/reader/src/content/schema.ts` | `ContentDocument` union + renderer `Page`/`Block` = v3 types |
| `apps/reader/src/content/limits.ts` | `CONTENT_LIMITS_V3`; `SUPPORTED_SCHEMA` `[1, 3]` |
| `apps/reader/src/content/parse.ts` | `version === 3` dispatch; `layout` in `FIELD_NAMES` |
| `apps/reader/src/content/repeat.ts`, `src/flags/use-flags.ts` | `schemaVersion === 2` checks accept 3 (`>= 2`) |
| `apps/reader/src/direction/effective.ts` | `documentLayout`, `pageLayout`, `blockLayout`, `effectiveJustify` |
| `apps/reader/src/components/ReadingScreen.tsx` | layout classes on article/page, section for the banner, `ThemeToggle`, last-line hook |
| `apps/reader/src/components/ReaderHeader.tsx` | `variant`, `section`, `themeSlot` |
| `apps/reader/src/components/ContentBlock.tsx` | spread class and `data-justify-target` on paragraph/heading; `PageView` page class |
| `apps/reader/src/components/VerseBlock.tsx` | spread class, spread-aware justify, parts flex row with quote placement, targets |
| `apps/reader/src/components/ReadingScreen.module.css` | gap custom property, `.articleSpread`, `.pageSpread`, `.spread` text rules, `.headerBanner` grid |
| `apps/reader/src/components/Verses.module.css` | verse-run gap custom property, `.partsRow`, quote-hug classes, `[data-last-line='fill']` |
| `apps/reader/src/styles/tokens.css` | spread tokens, `--spread-scale` media query, explicit dark/light selectors, comment |
| `apps/reader/src/i18n/en.ts`, `he.ts` | theme names, toggle labels, status text |
| `apps/reader/src/app/App.tsx`, `src/main.tsx` | `ThemeProvider`; pass the guarded `localStorage` as `themeStorage` |
| `apps/reader/src/group/session-store.ts` | doc comment: `safeLocalStorage` serves flags and theme |
| `apps/reader/index.html` | `<script src="/theme-init.js"></script>` early in `<head>` |
| `eslint.config.js` | block for `apps/reader/public/**/*.js`: `sourceType: 'script'`, globals `window`, `document` read-only |
| `apps/reader/test/boundaries.node.test.ts` | `localStorage` users: `session-store.ts` in `src` plus `public/theme-init.js` reading only `reader:v1:theme`; `safeLocalStorage` still only in `main.tsx`/`App.tsx` |
| `apps/reader/test/build-output.node.test.ts` | exactly one classic script `/theme-init.js` before the first stylesheet; all others `/assets/*.js` modules; file served from `dist/` with no sink names (`innerHTML`, `eval`, `Function`, `write`) |
| `apps/reader/test/fingerprint.node.test.ts`, `parse.test.ts`, `content-schema-v2.test.ts`, `library-plugin.node.test.ts` (sample counts, if counted), `readme.node.test.ts` | v3 vector; range `[1, 3]`; v2 unchanged; new sample; README checks for v3 and the theme key |
| `apps/reader/README.md`, `apps/reader/CHANGELOG.md`, `docs/conventions.md` | docs (section 8) |
| `docs/issues/183/STATE.md` | phase, PR |

Not changed: `server/headers.ts` (CSP byte-identical), `server/*` (the new
public file is served by the existing in-memory map), `tools/author` (keeps
writing v2), packages, sync server.

## 7. Data model, Docker, compose

- No database. Content schema change only (section 5); v1/v2 files and
  fingerprints unchanged.
- `Docker impact: none` (the Dockerfile copies `dist/`, which now also holds
  `theme-init.js` and the new sample).

## 8. Docs impact

- `apps/reader/README.md`: "Content schema version 3" section (shape,
  `layout` levels and what each level controls, `justify: false` in spread
  blocks, example with invented text, v3 test vector, stack note: v3 grows
  with #186/#184 until released); "Schema-version policy" range `[1, 3]`;
  theme setting (key `reader:v1:theme`, values, how to clear, device-wide,
  never sent); Trusted Types section names `/theme-init.js` as the one
  classic script and why.
- `apps/reader/CHANGELOG.md` "Unreleased": spread layout (v3) and the theme
  control.
- `docs/conventions.md` (in the ADR chunk): rows "Content schema v3 (#183)"
  and "Theme setting (#183)"; Styling row note "explicit theme by
  `data-theme` (0036)"; next free ADR number 0037.
- `tokens.css` header comment. No `docs/protocol.md` change.

## 9. Test plan (mapped to acceptance criteria)

All fixtures use **invented** text (neutral sentences about weather, trees,
a walk; Hebrew, English, Arabic), never liturgical, Hanukkah or Sefaria
text.

| AC | Unit / component | Browser (`e2e/layout.spec.ts`, sample `samples/layout-mixed`) |
|---|---|---|
| (a) full justify incl. last line | `spread-layout.test.tsx`: spread verse/paragraph get the justify class and `data-justify-target`; heading/instruction do not; `justify: false` closest wins | 390px viewport: a multi-line verse whose last line is >= 50% gets `data-last-line="fill"`, computed `text-align-last: justify`, and every line's rects reach both column edges (1px) |
| (a) short last line fallback | `last-line.test.ts`: ratio from synthetic rects (one line, many lines, two rect fragments on the last line, empty), threshold 0.5 boundary | a verse crafted to end with 1-2 short words: the test first asserts the natural last-line ratio < 0.5 (fails loudly if the font changes), then no `data-last-line`, last line starts at the start edge; resize 390 -> 1024 re-decides without changing `scrollY` |
| (b) word spacing | class test | computed `word-spacing` = 0.5vmin in px (±0.5) |
| (c) 150% / 100% | `tokens.node.test.ts`: `--spread-scale` 1 and 1.5 at `min-width: 430px`, sizes in `rem` via `calc` | computed font size = 1.5 × `--text-body` px at 1024px, = 1 × at 400px |
| (d) block gap | class test: `.pageSpread` only on spread pages | gap between two paragraphs ≈ `clamp(8px, 3vh, 48px)` at two heights; verse run ≈ a third |
| (e) column | class test | at 1280px article content width <= 567px + 2 × 4vw; at 320px `scrollWidth <= clientWidth` (no horizontal scroll) |
| (f) parts | `spread-layout.test.tsx`: two items, separator inside A's item, quote classes on A/B, text content (copy) has no quotes; standard book markup unchanged | 1024px: both halves on one line, B's end edge at the column end; 360px: B wraps below A; dash glyph rendered, not in `textContent` of the halves |
| (g) banner | `reader-banner.test.tsx`: title + section; section from first **visible** heading (hidden by flag -> next visible heading or none); no heading -> one line; no title; page turn updates; not a live region | banner shows title and section; turning to a page with no heading drops line 2 |
| (g) theme | `theme-store.test.ts` (exact values, invalid removed, `system` removes key, storage throws); `theme-init.node.test.ts` (runs `public/theme-init.js` in `node:vm` with fake `window.localStorage`/`document`: light, dark, system, junk, throwing storage; key equals `THEME_KEY`); `theme-toggle.test.tsx` (cycle order, en/he names, status text only after a press, focus stays, works without storage, rendered in a standard book's header, **no `updatePosition`** on the fake client); `tokens.node.test.ts` (both dark blocks identical) | press cycles system -> light -> dark, `html[data-theme]` and computed `--color-bg` follow; reload keeps it; **no flash**: with the stored `dark` and the app's module script delayed 1 s by `page.route`, `body` background is already the dark value before the app runs; library screen dark too; no CSP/Trusted Types violation (the shared `guard` fixture) |
| RTL / Arabic / LTR | `spread-layout.test.tsx`: `dir`/`lang` kept per block | Hebrew page (rtl), English page (ltr), Arabic page: alignment start side correct, Arabic line height 1.85 |
| Opt-in / existing books unchanged | `content-schema-v3.test.ts` (layout at each level, refused on instruction and in v2/v1, unknown value, all v2 rules in v3, range `[1, 3]`, a `[1, 2]` parser refuses v3 as unsupported); `fingerprint.node.test.ts` (v1, v2 vectors unchanged, new v3 vector); existing suites green | `samples/verses-he` (v2): article max width and block gap equal today's values, no `data-last-line`, theme toggle present; existing `verses.spec.ts` green |
| Phone / tablet / desktop | | 360, 768, 1280 viewports: no horizontal scroll, banner centred |
| Sync, page count/order | group test: no `updatePosition` from theme/layout | existing group specs green |

Plus: `build-output.node.test.ts` and `boundaries.node.test.ts` updates
(section 6); `readme.node.test.ts` checks the theme key and v3 docs.

## 10. Risks and edge cases

- **v3 freeze across the stack** (ADR 0036 D1): if a reader release is cut
  after #183 and before #184, books using #186/#184 fields would be refused
  by released v3 readers as unknown fields instead of "needs a newer app".
  Mitigation: no reader release between the merges (Gate 2 question).
- **Measurement cost** on a 1000-block page: two forced layouts per pass;
  passes run only on page change, resize and font load, and are O(text
  nodes); a unit test feeds 1000 targets to the pass to keep it linear.
- **Safari**: `text-align-last` supported (16+); `text-justify` ignored
  (falls back to inter-word for Hebrew/Latin). Arabic gets word-gap
  justification only, no kashida (design 4.7).
- **Fonts loading late** (#176): change line breaks; `loadingdone` reruns
  the pass.
- **`vmin`/`vh` words and gaps** with a mobile URL bar: `vh` changes as the
  bar hides; the gap is clamped and margin-only (no scroll jump beyond the
  browser's own).
- **Repeat counter rows** in spread books: verse keeps `flex: 1 1 16rem`;
  counter unchanged.
- **Theme script cache**: `max-age=3600` on a non-hashed file; its content is
  stable, and a stale copy only means the previous script for an hour.
- **Storage blocked**: theme works for the page view, not persisted, silent.
- The authoring aid can't write `layout` yet (follow-up / #186).

## 11. Security-sensitive areas

Security-sensitive: yes

- **Untrusted input / schema**: content schema v3 parsing of bundled,
  host-mounted and `?src`-fetched files and v3 leader metadata
  (`schema-v3.ts`, `parse.ts`, `limits.ts`); must keep strict validation,
  no defaults/transforms, `Map`-based lookups, error text truncation.
- **Script surface under CSP + Trusted Types**: a new same-origin classic
  script `/theme-init.js` in `<head>` (`index.html`, `public/`), no CSP
  change; build-output test pins it.
- **Client storage**: a second `localStorage` key `reader:v1:theme`
  (`theme/theme-store.ts`, `public/theme-init.js`), exact-match validation,
  boundary test widened by exactly these two files.
- **DOM writes**: `data-theme` and `data-last-line` attributes with constant
  values only; no selector built from file text.
- No new dependencies, no protocol, server or secret changes.

## 12. Implementer model

Implementer model: opus
Reason: security-sensitive schema bump with extension points for two stacked
issues, an open ADR, a layout-measurement hook and ~20 files.

## 13. Implementation chunks

1. `docs(adr): accept 0036 content schema v3 layout and theme setting`
   (ADR status Accepted with the Gate 2 choices, `docs/conventions.md` rows,
   next free ADR 0037)
2. `feat(reader): add content schema v3 with the layout option` (schema-v2
   exports, schema-v3, parse dispatch, limits, types, `>= 2` checks, v3
   vector, schema/parse/fingerprint tests)
3. `feat(reader): resolve the reading layout per book, page and block`
   (`effective.ts` helpers + tests)
4. `feat(reader): add the spread layout tokens and text styles` (tokens,
   gap custom properties, article/page/block classes, VerseBlock parts row,
   ContentBlock, component tests incl. standard-book invariance)
5. `feat(reader): keep short last lines at the start side`
   (`layout/last-line.ts`, `use-last-line-fit.ts`, tests)
6. `feat(reader): show the book and section banner in spread books`
   (ReaderHeader variant, section source, tests)
7. `feat(reader): add the system, light and dark theme setting`
   (tokens dark selectors, theme store/dom/provider, `public/theme-init.js`,
   `index.html`, eslint block, boundaries and build-output tests)
8. `feat(reader): add the theme control to every reading header`
   (ThemeToggle, i18n, tests incl. no `updatePosition`)
9. `test(reader): cover the spread layout and theme in the browser`
   (`samples/layout-mixed.json` invented text, `e2e/layout.spec.ts`)
10. `docs(reader): document schema v3, the spread layout and the theme`
    (README, CHANGELOG, tokens comment)
