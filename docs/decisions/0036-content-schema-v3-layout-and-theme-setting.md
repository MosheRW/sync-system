# 0036. Content schema v3 with a per-book reading layout, and the theme setting

- Status: Accepted
- Date: 2026-12-08
- Issue: #183

## Context

#183 adds the "hadlakat-nerot" reading layout (rows a-g of the issue: full
justify including the last line, extra word spacing, 150% text on wide
screens, a viewport-relative block gap, a ~567px column, a spread two-part
verse and a two-line header banner) and a light/dark theme control.

Fixed by the user (Gate 1 and design, 2026-12-08):

- The layout is a **per-book opt-in**; books that do not opt in render
  exactly as today. It reuses ADR 0028's placement rules (document, page,
  block; closest wins), like `justify`.
- First check whether a reader-side setting avoids a schema bump. If not,
  #183 introduces **content schema v3**; v1/v2 files and fingerprints stay
  unchanged, older readers refuse v3 with the existing unsupported-version
  error, and #186 (inline emphasis) and #184 (notes) extend the same v3.
- The theme control is **not** gated by the opt-in: 3 states (system,
  light, dark; nothing stored = system), on every reading page of every
  book, applied app-wide, persisted, with no flash of the wrong theme under
  the existing CSP `script-src 'self'` and Trusted Types with no policy
  (#21).

ADR 0004 C1 and ADR 0028 make the schema version the only extension
mechanism: strict validation, any new field means a new version, and the
fingerprint algorithm is versioned with the schema. ADR 0027 keeps flag
choices in `localStorage` through a guarded, validated store. ADR 0002 says
the theme follows `prefers-color-scheme` with no toggle (v1).

Open for this ADR: the opt-in mechanism (A), the field shape (B), the value
name (C), the v3 life cycle across the #183 -> #186 -> #184 stack (D), the
theme storage (E), the no-flash mechanism (F), and how the dark tokens are
reached by an explicit choice (G).

## Options

### A. Opt-in mechanism

1. **A content field in a new schema version v3 (recommended).** The book
   carries its layout, so it is the same wherever the file is read
   (bundled, host-mounted, `?src`, every group member) and the fingerprint
   covers it. The only option that can express the page and block levels
   Gate 1 asks for. Cost: a schema bump, which #186/#184 need anyway.
2. A deployment setting (for example `READER_LAYOUT_BOOKS=<content IDs>`).
   No schema change, but the layout is not part of the book: a `?src` book
   or another deployment shows the standard layout, group members on
   different deployments differ, it cannot reach page or block level, and
   it adds an environment variable (ADR 0015) for a content concern.
3. A per-book choice the reader makes on the device (`localStorage`, like
   ADR 0027). No schema change, but it is not the author's opt-in the spec
   describes, each reader must find and turn it on, and it cannot reach page
   or block level.
4. A new default for every book. Rejected at Gate 1 (existing books change
   look, no opt-out).

Result of the check Gate 1 asked for: no reader-side setting meets
"per book, with the document/page/block placement rules"; options 2 and 3
are book-level at most and not carried by the book.

### B. Field shape

1. **One enum field `layout`, at document, page and block level, closest
   wins (recommended).** `layout?: "standard" | "spread"`. On blocks it is
   allowed on `verse`, `paragraph` and `heading` (it does nothing on
   `instruction`, so strict validation refuses it there, like `justify` on
   non-verse blocks in v2). What each level controls:
   - document value: the page chrome (header banner, row g) and the
     reading column (row e);
   - effective page value (page, else document): the gap between that
     page's blocks (row d);
   - effective block value (block, else page, else document): the block's
     text rules (rows a, b, c, f).
     `"standard"` at a lower level switches an inherited `"spread"` off (the
     enum's version of `false`). An enum leaves room for a later layout
     without a new field.
2. A boolean `spread?: boolean` at the same levels. Same rules, one fewer
   value to explain, but a second layout later needs another field and the
   combinations of two booleans.
3. Document level only. Smallest, but not the placement rules Gate 1 asked
   for, and an author cannot keep a prose page standard inside a spread book.

In a spread block, row a (full justify) is **on by default**; an explicit
`justify: false` on the verse, its page or the document turns it off
(closest wins, as today). A spread block never changes `justify: true`
meaning in a standard block.

### C. Value name

1. **`"spread"` (recommended):** describes the look (text spread edge to
   edge, spaced blocks), not the project it came from; reads well in a
   public, general schema.
2. `"hanukca"`: matches the issue's vocabulary, but names one reference app
   in a general schema and says nothing to an author about the look.

Token and class names follow the chosen value (`--spread-*`,
`.layoutSpread`; the design's `--hk-*` names map one to one).

### D. Life cycle of v3 across the stack

1. **v3 is introduced here and stays open until the first reader release
   that contains it (recommended).** #186 (ADR 0037) and #184 (ADR 0038)
   add their fields to v3 in their own PRs; v3's shape and limits freeze
   with the first reader release after #184 merges. No reader release (no
   `reader-v*` tag, no image) is cut between the #183 merge and the #184
   merge. One version bump for the whole stack, as the specs ask.
2. Each issue gets its own version (v3 here, v4 for #186, v5 for #184).
   Always safe to release in between, but three versions for one feature
   set, and two of them exist only for a few days.

### E. Theme setting storage

1. **`localStorage` key `reader:v1:theme`, a plain string `light` or `dark`;
   no key means system (recommended).** "System" removes the key, so a
   reader who never chooses stores nothing (like ADR 0027 removing the flag
   key). Read through the same guarded storage (`safeLocalStorage()`), exact
   match on read, any other value removed. A plain string (not JSON) keeps
   the pre-paint script (F1) to a few lines with no parser. Device-wide, not
   per book. It reveals nothing about the reader beyond a display choice.
2. The ADR 0027 envelope `{"v":1,"theme":"dark"}`. Consistent with flags,
   but the pre-paint script would need `JSON.parse` and a schema check for
   one word; the key already carries `v1`.
3. A cookie read by the server, which renders `data-theme` into the HTML.
   No script needed, but the HTML stops being one cached body per server
   (today `index.html` is rendered once at startup), the server reads a
   request value into the page, and the choice is sent on every request.

### F. No flash of the wrong theme

1. **A same-origin classic script in `<head>`: `/theme-init.js`
   (recommended).** A static file in `apps/reader/public/` (copied to
   `dist/` as is, served from the in-memory map, `max-age=3600`), loaded
   with `<script src="/theme-init.js"></script>` before the stylesheets. It
   is parser-blocking, so it runs before the first paint; it reads the key
   in a `try`, and on an exact `light`/`dark` match calls
   `document.documentElement.setAttribute('data-theme', value)`. Allowed by
   `script-src 'self'` with no CSP change; `setAttribute('data-theme', …)`
   is not a Trusted Types sink, and a parser-inserted `<script src>` needs
   no policy. No inline script, no hash, no nonce.
2. Set the attribute first thing in the module entry (`main.tsx`). Module
   scripts are deferred: the browser can paint the page background from the
   stylesheet before the module runs, so the flash stays possible.
3. A cookie and a server-rendered attribute (E3). Works with no script, at
   the costs listed in E3.
4. An inline script with a CSP hash. Widens `script-src`, and a hash has to
   be kept in step with the script; rejected by the #21 policy direction.

### G. Reaching the dark tokens by an explicit choice

1. **Two selectors over the same values, checked by a test
   (recommended).** The `prefers-color-scheme: dark` block applies to
   `:root:not([data-theme='light'])`; a second block
   `:root[data-theme='dark']` holds the same declarations; `color-scheme`
   follows (`light` / `dark` on the attribute, `light dark` without it). A
   unit test parses `tokens.css` and fails if the two dark blocks ever
   differ. No colour value changes, so every existing contrast check holds.
2. CSS `light-dark()` on every colour token with `color-scheme` switched by
   the attribute. No duplication, but needs Safari 17.5+ / Chrome 123+; on
   an older browser every colour token becomes invalid.

## Decision

Accepted at Gate 2 (user, 2026-12-09): **A1, B1, C1, D1, E1, F1, G1**.

- D1 as accepted: v3 stays open across the whole stack, which has grown to
  #183 -> #186 -> #184 -> #190. No reader release (no `reader-v*` tag, no
  image) is cut until the top of the stack (#190) merges; v3's shape and
  limits freeze with the first reader release after that.

Schema v3 (TypeScript notation, `?` = optional). v3 is v2 plus `layout`;
every v2 field, rule and limit applies unchanged:

```ts
type Layout = 'standard' | 'spread';
interface ContentDocumentV3 extends Omit<ContentDocumentV2, 'schemaVersion' | 'pages'> {
  schemaVersion: 3; // supported range becomes [1, 3]
  layout?: Layout; // chrome, column, and the default for pages and blocks
  pages: PageV3[];
}
interface PageV3 extends Omit<PageV2, 'blocks'> {
  layout?: Layout; // block gap of this page, default for its blocks
  blocks: BlockV3[];
}
// `layout?: Layout` is added to TextBlock (paragraph, heading) and VerseBlock;
// refused on InstructionBlock as an unknown field.
```

Fingerprint: unchanged algorithm (ADR 0004 D1, ADR 0028 D1). A v3 test
vector is added next to the v1 and v2 ones; the v1 and v2 vectors stay
byte-identical.

Theme: `localStorage` `reader:v1:theme` = `light` | `dark` (absent =
system); `/theme-init.js` sets `data-theme` on `<html>` before first paint;
the app's theme store is the only other reader or writer of the key.

## Consequences

- Readers up to v2 (1.0.x) refuse v3 files with "needs a newer app"
  (`schema-version-unsupported`) and v3 leader metadata as
  `unsupported-schema`; no protocol change. A v2 file using `layout` is
  refused as an unknown field (strict v2 untouched).
- The code that checks `schemaVersion === 2` for v2-only features (flags,
  repeat counts) must accept v3 too.
- v3 is not frozen until the first reader release containing it (D1): the
  release owner must not cut a reader release between the #183 and #184
  merges. If that ever has to happen, #186/#184 move to v4 instead.
- The authoring aid (#125) keeps writing v2 in #183; a `layout` directive is
  a follow-up (or part of #186, which extends the aid anyway).
- A second `localStorage` user (the theme store) and a second script file
  (`/theme-init.js`): the boundary test that confines `localStorage` and
  the build-output test that pins every `<script>` are widened to exactly
  these two, and the README documents the key and how to clear it.
- ADR 0002's "theme follows `prefers-color-scheme`, no toggle" is extended,
  not reversed: with no choice stored, behaviour is identical.
- `docs/conventions.md` gains "Content schema v3" and "Theme setting" rows.
