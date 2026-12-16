# Security review (plan): #190 counted sections (schema v3) and their counts on the group position

Mode: plan. Reviewed: `docs/issues/190/spec.md`, `design.md`,
`architecture.md`, ADR 0040 (Proposed), the earlier plan reviews
`docs/issues/183/security.md` (C1-C10), `docs/issues/186/security.md`
(E1-E10), `docs/issues/184/security.md` (N1-N12), and the current code:
`src/content/schema-v2.ts` (`shortLabel`, `BIDI_CONTROL`, `bodyText`,
counted-verse cap), `src/content/limits.ts`, `src/content/parse.ts`,
`src/content/canonical-json.ts` (`MAX_DEPTH`), `src/group/position.ts`
(two-step decoder, `MAX_POSITION_COUNTS = 256`),
`src/components/RepeatCounter.tsx` (`verseName`, `aria-label`),
`src/config/schema.ts` (`srcMaxBytes`, default 5 MB, max 50 MB).

**Verdict: PASS.** No critical or high finding. The new nested structure is
a fixed two-level shape with array caps in the structure step, and the
peer-facing position format, decoder and send path are unchanged (only the
length the decoder compares against now includes sections). One medium
finding (M1, a quadratic regex on heading text that a crafted book can use
to freeze the tab) and three low findings. The required controls S1-S14
(section 4) become part of the plan. C1-C10, E1-E10 and N1-N12 still apply
unchanged; the S controls only add what nesting needs.

## 1. Assets and trust boundaries

| Asset / boundary | Notes |
| --- | --- |
| `section` blocks in v3 files (bundled, host-mounted, `?src`) | Untrusted. New nesting level: `blocks` inside a top-level block, `label` 1-80, `repeat` 2-1000, `when`. A `?src` book can come from any origin the src policy allows, up to `srcMaxBytes` (max 50 MB). |
| Heading text used as a name | Untrusted, up to 20 000 characters, bidi controls **allowed** (`bodyText`, unlike `shortLabel`). Now flows into an `aria-label`, the live-region announcements and the Reset name. |
| Group position `counts` (v2/v3) | Written by the leader's client, relayed opaque by the server. Format unchanged; `counts[k]` now may be a section's count. Every member treats it as hostile (C3/N1/N2). |
| `keepFinished` (#185, ADR 0039) | Section taps and Resets become same-page updates; must go through `sendSamePage` only (N9). |
| Recovery copy in `sessionStorage` | Integers only (counts, note indexes); unchanged. |

## 2. Threats (STRIDE, brief)

- **DoS (content):** a crafted book with deep nesting (stack overflow in
  zod, render or canonical JSON), many sections times many children (DOM
  blow-up), or a long whitespace-heavy heading fed through a backtracking
  regex on every name computation (M1). Mitigated by the fixed shape, the
  structure caps, the page total (S1, S2, S9) and a bounded, linear name
  helper (S7).
- **Tampering (content):** bypassing per-block rules by nesting (inline
  grammar, note markers, `when`, verse `repeat`, `layout`) or smuggling
  data in the child `blocks: z.unknown()` field. Mitigated by the shared walk
  over every child and the rule order (S1, S11).
- **Tampering (peer position):** a leader sends `counts` that don't fit the
  member's sections book (length, values over a section's `repeat`).
  Unchanged two-step decoder, ignore-as-a-whole (S4).
- **Spoofing (UI):** bidi controls or line breaks in a heading escaping the
  FSI/PDI isolate in "Repeat counter, {name}: 0 of 7" and the announcements
  (L1, S7).
- **Elevation (cross-feature):** a member counting a section, or a section
  send clearing members' finished flags (S5).
- **Information disclosure:** none new. No section text is sent, stored or
  logged; only integers leave the device (N11).

## 3. Findings in the plan

| # | Severity | Location | Issue | Fix |
| --- | --- | --- | --- | --- |
| M1 | Medium | architecture 4.4 (`truncate80(collapse(item.heading))`), `RepeatCounter.tsx:20` regex `/\s*[\r\n]+\s*/g` | The collapse regex backtracks quadratically on a long run of whitespace without a line break. Today it only sees verse labels (max 32 chars). The plan feeds it heading text (max 20 000 chars, before truncation). Measured locally: `'a' + ' '.repeat(19999)` takes about 190 ms per call in Node. A `?src` book with 256 such sections costs about 50 s per full name pass, and names are recomputed for announcements and renders, so the tab freezes for anyone who opens the link (solo or a member following the leader). | Bound the input **before** any regex: slice the heading to a small multiple of the 80-character cap (for example 320 UTF-16 units, without splitting a surrogate pair), then collapse with a linear pattern (for example replace `/[\r\n]+/g` and then trim spaces around it in one pass, or `/\s+/g` -> `' '` on the bounded string), then truncate to 80 code points. Compute every section name once per loaded book (in the repeat table or a `useMemo` keyed by the document), never per render or per tap. Test: a 20 000-character `"a" + spaces` heading names in under 20 ms. |
| L1 | Low | ADR 0040 D1, architecture 4.4 | Heading text may contain bidi controls (`bodyText` allows them, `shortLabel` doesn't). A PDI or RLO inside the heading ends the FSI isolate early and reorders the rest of the accessible name and announcement ("Repeat counter, ...: 0 of 7"), so the badge can read as different app text. Local effect only. | Strip `BIDI_CONTROL` characters (and line breaks) from the heading-derived name before wrapping it in FSI/PDI. Reuse the existing `BIDI_CONTROL` pattern from `schema-v2.ts` (export it), don't write a second list. `label` is already refused with bidi controls. |
| L2 | Low | architecture 4.1 (`RepeatSection` renders children through `ContentBlock`) | `ContentBlock` -> `RepeatSection` -> `ContentBlock` is a recursion through the renderer. A validated file can't nest sections, but the renderer is also exercised with unvalidated documents (N6 "render never throws"), and nothing in the plan stops a `section` child from rendering another `RepeatSection`. | Children render in a "child" mode (prop or a separate dispatcher): a child of type `section`, or any unknown type, renders nothing. Children get no `index`, `pageIndex` or `repeat` (as planned), so they can't count or anchor. Component test with an unvalidated nested section. |
| L3 | Low | architecture 5.1 (`label` zod max 80 shared by verse and section) | Raising the shared `label` field to 80 in zod and relying on step 2 to re-check 32 for verses is easy to get wrong, and if the v3 shape reuses the v2 field object the v2 verse cap (ADR 0028) could loosen. | Leave `schema-v2.ts` field definitions as they are (only add exports). Prefer the variant where the section has its own `label` shape (`shortLabel(80)`) and verses keep `shortLabel(32)`. Tests: a 33-character verse label is refused in v2 and in v3 (top level and inside a section), an 81-character section label is refused, an 80-character one is accepted. |

No critical or high finding.

## 4. Required controls (part of the plan)

- **S1 Fixed two-level shape.** Two separate, non-recursive zod objects
  (top-level block, child block). No `z.lazy`. The child `blocks:
  z.unknown().optional()` is never read, iterated, spread, quoted,
  canonicalised or put in an error detail. Rule 11 refuses it by presence
  only (`Object.hasOwn` or `!== undefined`) with a fixed detail. Every
  object stays `.strict()`.
- **S2 Caps before walks.** In zod, a section's `blocks` is
  `.min(1).max(blocksPerPage)`, so zod never walks a longer list. In step 2,
  the page total (rule 1) adds up array lengths only, with an early exit
  above 1000, **before** any per-child rule runs. The counted-item cap
  (rule 13) is book-wide, counts top-level verses with `repeat` and every
  section (hidden included), and stops at the 257th item.
- **S3 One ordinal order.** The validator's counted-item count, the repeat
  table (`table.items`) and the encoder use the same order: top-level
  blocks only, pages then blocks, hidden included. `MAX_POSITION_COUNTS`
  stays equal to `countedVerses` (256). Test: for the sample and a 256-item
  mix, `table.items.length` equals the validator's count, and kinds and
  ordinals match the constants listed in the test.
- **S4 Decoder unchanged.** No section-specific branch in `position.ts`.
  Step 1 (exact keys, `counts` length 1-256 checked before iteration, safe
  integers) and step 2 (`counts.length === table.items.length`,
  `counts[k] <= items[k].total`, else counts ignored as a whole, page still
  followed) stay as in C3/N1/N2. Hostile tests on a sections book: length
  one short, one long, a section count above its `repeat`, a count of a
  hidden section above its `repeat`.
- **S5 Leader-only, one send path.** A member's section badge is read-only
  and `RepeatSection` never calls `onCount`/`onReset` in `readonly` mode. No
  new `updatePosition` caller. Section taps and Resets reach the wire only
  through `useGroupRepeat` `send` -> `sendSamePage` with `keepFinished: true`
  (N9). Tests record the fake `updatePosition`'s second argument for a
  section tap, a section Reset, and a page move (no option).
- **S6 Strict section fields.** Allowed fields exactly `type, repeat,
  blocks, label, when`; everything else `unknown-field`. `repeat` integer
  2-1000. `label` 1-80 with the `shortLabel` rules (well formed, no bidi
  control). `when` must be a declared flag (existing check). `section` is
  refused in v1/v2 by the unchanged v2 enum. v2 validation output is
  byte-identical (existing v2 tests and vectors unchanged). See L3.
- **S7 Bounded, clean names.** `countedName` for a section: `label` is
  collapsed (max 80, cheap). A heading is sliced to a bounded length first,
  then bidi controls stripped, then line breaks collapsed with a linear
  pattern, then truncated to 80 code points without splitting a surrogate
  pair, then wrapped in FSI/PDI. Names are computed once per loaded book,
  not per render or tap. "Section n" uses an integer only. Tests for M1 and
  L1 as above. (M1, L1.)
- **S8 Text-only rendering.** The section name reaches the DOM only as the
  React `aria-label` prop (escaped attribute value), as the verse label does
  today; no `innerHTML`, no `dangerouslySetInnerHTML`, no file text in any
  other attribute, `key`, `id`, class or selector (`data-section` is empty,
  `data-block-index` and `data-done` carry no file text). Children keep
  every #186/#184 rendering control (E1-E3, N5-N7). `samples/sections-mixed`
  is added to `e2e/trusted-types.spec.ts` with zero CSP and Trusted Types
  violations; the React DOM `innerHTML` site count is unchanged.
- **S9 No render recursion.** See L2: children render in child mode; a
  `section` or unknown child renders nothing; children get no index,
  `pageIndex` or `repeat`.
- **S10 Hidden sections stay hidden.** A hidden section's children are never
  rendered, never feed the #183 banner's "first visible heading", and never
  get note-marker DOM; it keeps only its ordinal slot. Its name may still be
  computed (from the file) but is never shown or announced while hidden.
- **S11 No rule bypass through nesting.** `forEachPageBlock` is pure, one
  level deep, runs only on the typed document after the structure step, and
  every v3 hook (#186 inline grammar, #184 note markers and numbering) runs
  on every child exactly as on a top-level block. Tests: an invalid
  emphasis, an unknown note marker, a child `when`, a child verse `repeat`,
  a child `layout` value outside the enum, each inside a section, refused
  with the child path.
- **S12 Error paths and details.** `inner block n` is built from integer
  path segments only. Details quote file values only through `quote()`
  (`QUOTE_MAX_LENGTH`), after the length check; rules 8-11 use fixed texts.
- **S13 Sizes and scope.** Largest v2/v3 positions still asserted at
  1315/1375 bytes; the 1400 floor unchanged. No change under
  `apps/sync-server`, `packages/*`, `server/headers.ts` (CSP), Dockerfiles or
  compose. No new dependency.
- **S14 Canonical JSON depth.** `canonical-json.ts` `MAX_DEPTH` (32) stays
  as is. The new fingerprint vector for a sections file proves a valid file
  fingerprints; update the comment that says the schema nests 5 levels.

## 5. What I will check in code mode

- S1-S14 against the diff, plus C1-C10, E1-E10, N1-N12 where the diff
  touches them.
- `schema-v3.ts`: no `z.lazy`, the child `blocks` field never read, caps
  before the page walk, rule order, v2 file untouched apart from exports.
- `repeat/name.ts`: the order slice -> strip bidi -> linear collapse ->
  truncate, and memoisation; I will time the M1 input myself.
- `RepeatSection.tsx`/`ContentBlock.tsx`: attributes, child mode, readonly
  path; `position.ts` unchanged apart from the rename; `same-page.ts`
  callers.
- Scanners: gitleaks on the PR commits, semgrep on the changed files,
  `npm audit --audit-level=high` (pnpm lockfile unchanged expected).
