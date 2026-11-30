# Security review (plan): #123 display verses (content schema v2)

Reviewed: [architecture.md](architecture.md) (commit fa2b327),
[ADR 0026](../../decisions/0026-content-schema-v2-verses-and-flags.md),
[ADR 0027](../../decisions/0027-reader-flag-choices-in-local-storage.md),
[spec.md](spec.md), [design.md](design.md), `docs/conventions.md`, ADRs 0004,
0006, 0009, and the code the plan touches: `apps/reader/src/content/`
(`parse.ts`, `schema.ts`, `limits.ts`, `loader.ts`, `canonical-json.ts`,
`fingerprint.ts`, `compare.ts`), `src/group/session-store.ts`,
`src/components/PlainText.tsx`, `plugins/library.ts`,
`test/boundaries.node.test.ts`.

**Verdict: PASS**: critical 0, high 0, medium 0, low 6. The plan keeps the
existing defences (strict zod schemas, jitless zod under a CSP without
`unsafe-eval`, 5 MiB byte cap and origin allow-list for `?src`, text-only
rendering with an ESLint HTML-sink ban, Trusted Types with no policy, guarded
strictly validated browser storage) and extends each of them to the new
fields. The required controls below are part of the plan.

## Assets and trust boundaries

- **Assets:** the integrity of the reading page (no script or markup from a
  content file); the availability of the reader tab while it parses a file;
  the fingerprint as a sameness check between group members (v1 values must
  not drift); the reader's privacy (flag choices can reveal observance, for
  example "first night" or "Friday evening" on in a holiday book); group
  credentials in `sessionStorage` (must not move).
- **Boundary 1, content file to the app:** `?src` files from an allow-listed
  origin are fully untrusted; bundled files are operator-controlled but go
  through the same parser (and the build fails on an invalid one).
- **Boundary 2, `localStorage` to the app:** values read back are untrusted
  (another same-origin tab, a browser extension, the user, or an older or
  newer app version may have written them).
- **Boundary 3, the app to the group:** sync position and leader metadata
  leave the device; flags must not.
- No server, protocol, dependency, secret or crypto change (fingerprint
  algorithm unchanged).

## Threats (STRIDE, brief)

| Threat | Who / how | Plan's answer |
|---|---|---|
| Tampering / injection | A hostile `?src` file puts markup or script in a label, half, instruction or flag label | React text children / `PlainText` only; ESLint sink ban; Trusted Types; quote marks and dash from static CSS/app code |
| Tampering (prototype) | `__proto__`, `constructor` keys; `when: "__proto__"`; flag ID `toString` | Strict objects (unknown field); `Set` for flag IDs; own-property reads |
| DoS (CPU) | Pathological flag ID against the regex; huge `when` values | Length checked before an anchored, bounded regex; `when` must equal a declared ID |
| DoS (memory / time) | Max-size file packed with verses, parts, flags | 5 MiB cap (fetched), v1 page/block caps, small per-field caps, O(blocks) cross-reference with a `Set`; one page rendered at a time |
| DoS (robustness) | Malformed structure reaches a refinement that assumes valid types and throws | Finding L1 (loader catch turns it into a generic error, so not a crash) |
| Spoofing | A fetched book declares the same content ID as a bundled one and inherits the reader's flag choices; flag labels with bidi controls in interface chrome | Findings L5, L4; low impact |
| Information disclosure | Flag choices persisting on a shared device; flags leaking into URLs, logs or sync | ADR 0027 (one key per book, "Hide all" removes it, README note); AC19 tests; finding L6 |
| Integrity (fingerprint) | zod output differs from the file (defaults/transforms), v1 fingerprints drift | No `.default()/.transform()`, raw-vs-validated test, v1 samples pinned before parser changes |
| Elevation | Flag/content data reaching `localStorage` keys or CSS selectors | Key built from a validated content ID; anchor by numeric index (required control C9) |

## Findings in the plan

No critical, high or medium findings. Advisories:

| # | Severity | Location | Issue (attack scenario) | Fix |
|---|---|---|---|---|
| L1 | Low | architecture.md section 3 "Validation" (block and document `superRefine`) | In zod 4 an object-level refinement can still run when nested fields failed their own checks. A refinement that walks `pages[].blocks[]`, `flags[]` or `parts` assuming the validated types can throw a `TypeError` on a crafted file (`flags: 5`, `parts: "ab"`). `loader.ts` catches it, so the reader shows a generic invalid-content screen instead of the typed error, but `parseContentValue` documents "never throws" and the build-time library plugin has no such catch. | Run the cross-reference check (flag-ID uniqueness, `when` declared) as a second pass on the **successfully parsed** document (typed data, returns a `ContentError`), or guard every refinement with type checks. Per-type block rules guard `typeof`/`Array.isArray` before use. Add tests: `flags` not an array, a flag not an object, `parts` not an array, a block that is not an object with `when` set, `pages` with a broken page plus a `when`: each returns `ok: false` and never throws. |
| L2 | Low | architecture.md section 5, ADR 0026 interface | The plan states per-type allowed fields but not every per-type requirement: `text` is optional on the merged block object, so `paragraph`/`heading`/`instruction` must still require it, the 500 cap on instruction text and the 1-20000 verse cap must be enforced per type, and `when` has no stated type or length. A file with a `when` of 20 000 characters or a non-string `when` must fail cheaply and be quoted truncated. | In the per-type rules: `text` required for `paragraph`, `heading` (0-20000), `instruction` (1-500); verse caps as in the table; `when` is `z.string()` with max 32 (the flag-ID length) checked before the `Set` lookup. Tests at max and max+1 and for missing `text` per type. |
| L3 | Low | `parse.ts` `FIELD_NAMES`, `EXPECTED`, the new `contentCode` mapping | These are plain object literals indexed by strings. Today the indexed keys come from the schema, not the file, so nothing is reachable; the plan adds keys and a new mapping from `params`, and a later change that pushes a file key into an issue path would make `FIELD_NAMES["constructor"]` return a function. | Use `Object.hasOwn(...)` (or a `Map`, or `Object.create(null)` literals) for every lookup, and map `params.contentCode` through an explicit `switch` with a safe default (`wrong-type`). |
| L4 | Low | design 6.2/6.3 (flag labels in the sheet, notice and its "Show \"label\"" button), ADR 0026 C1 | Flag labels from a fetched file appear inside interface chrome and as a switch's accessible name. `<bdi>` stops them reordering the surrounding UI, but bidi override or invisible format characters (U+202A-U+202E, U+2066-U+2069, U+200B-U+200F) inside a label can make two labels look identical or show text in a misleading order, so a reader may toggle the wrong section. Impact is limited to which part of the same book is shown. | Accept, or (recommended, cheap) refuse explicit bidi embedding/override/isolate controls (U+202A-U+202E, U+2066-U+2069) in the short single-line fields, flag `label` and verse `label` (`invalid-text`), keeping them allowed in body text where authors may need them. If accepted, record it in the README. |
| L5 | Low | ADR 0027 consequences ("two books with the same content ID ... share choices") | A `?src` file from an allow-listed origin can claim a bundled book's content ID and declare the same flag IDs, so it opens with the reader's remembered flags on. The hostile file could show that content unconditionally anyway, and nothing is read back or sent, so there is no gain for an attacker. | Accept (as the ADR does). No change needed; keep the key keyed by the validated content ID only, never by the raw `?src` URL or `?book` value. |
| L6 | Low (privacy) | design 6.2 (the sheet shows a storage line only when saving fails), ADR 0027 | Flag choices stay in `localStorage` after the tab closes with no expiry, one key per book. On a shared device, the next person sees "Sections · 1" and the turned-on flags, and the keys list the content IDs of books where a flag was used. The user agreed to "remembered on this device" (AC15) and the README will say so, but the reader in the app is never told. | For Gate 2 (user's choice): either accept, or add a short always-shown line in the sheet ("Remembered on this device. Hide all clears it.", en/he) so the persistence is visible where it happens. Either way the README note in the "Reloads, phone locks and storage" section is required (C12). |

## Required controls (part of the plan)

- **C1 v1 untouched.** `contentSchemaV1`, its messages and limits stay
  byte for byte; the five v1 sample fingerprints and the v1 vector are
  pinned in a commit before any parser change (chunk 2) and must not change
  later in the PR.
- **C2 Exact version dispatch.** `parseContentValue` picks the schema by
  exact integer (`1` → v1, `2` → v2); any other in-range value (if a caller
  passes a wider `SchemaRange`) is `schema-version-unsupported`, never a
  fall-through to v2. The gate order (missing, invalid, unsupported) and the
  own-property read stay.
- **C3 Validated value equals the file.** No `.default()`, `.transform()`,
  `.catch()`, `.preprocess()`, `z.coerce` or `.pipe()` in `schema-v2.ts`;
  `parts` is a two-string tuple. The v2 fingerprint test hashes the raw
  `JSON.parse` value and the validated value and expects equal results, and
  a test that each v2 field changes the hash.
- **C4 Strict everywhere.** `z.strictObject` at document, page, block and
  flag-entry level; `__proto__`, `constructor` and `prototype` keys at each
  v2 level are refused as unknown fields (tests). Flag-ID length (max 32) is
  checked before the anchored regex
  `^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$`; uniqueness and `when` lookups
  use a `Set` (never an object or `in`). Per-type rules as in L2.
- **C5 Never throws.** Cross-reference and per-type checks never throw on
  malformed input (L1); the tests listed in L1 exist.
- **C6 Well-formed text.** The lone-surrogate refusal applies to every new
  string: verse `label`, `text`, both `parts`, instruction `text`, flag
  `label` (flag `id` and `when` are covered by the pattern / `Set`).
- **C7 Error details.** Only the existing `InvalidContentCode` values; every
  file-derived value in a detail (unknown flag, duplicate flag, field name)
  goes through `quote()`/`truncate()` (40 code points); lookups as in L3.
- **C8 Text-only rendering.** Labels, halves, instruction text and flag
  labels are React text children or `PlainText` only. No file value goes into
  `style`, `className`, a CSS custom property, `href`, an `id`, a selector or
  a `data-*` attribute; `data-block-index` and React keys use the numeric
  file index only. Quote marks come from static CSS (`quotes` per `:lang()`,
  `open-quote`/`close-quote`); the dash and the instruction prefix come from
  app code and i18n. No inline `style` attributes (CSP `style-src 'self'`).
  ESLint sink ban, Trusted Types CSP and `zod` jitless stay unchanged.
- **C9 Scroll anchor.** `use-scroll-anchor` finds blocks through refs or a
  numeric `data-block-index` read with `Number()`; no selector is ever built
  from file text.
- **C10 Flag store.**
  - `flags/flag-store.ts` is the only module that reads or writes
    `localStorage`; `safeLocalStorage` lives in `group/session-store.ts`; the
    boundaries test enforces both and also that no token, pointer, position
    or code key is written to `localStorage`.
  - `safeSessionStorage` keeps its signature and behaviour (existing
    `session-store` tests unchanged and passing); the sync client's token
    storage still gets `safeSessionStorage() ?? 'memory'`.
  - The key is `reader:v1:flags:<contentId>` built only from the validated
    document's `contentId`.
  - Read: raw string longer than 4 KiB is deleted without parsing; then
    `JSON.parse` in `try`, then a strict codec (`z.strictObject({ v:
    z.literal(1), on: array(max 32) of flag IDs (length then pattern) })`,
    unique); anything invalid deletes the key; the result is filtered by the
    document's declared IDs (`Set`).
  - Write: validates the same way before `setItem`; an empty set calls
    `removeItem`; nothing is written until the reader toggles a flag (a book
    without flags never touches `localStorage`).
  - Every storage call is guarded; a failure shows `flagsNotSaved` and
    toggles keep working in memory.
- **C11 Flags stay local.** No flag ID, label or on-set in the sync position
  (`{v:1,pageIndex}`), group metadata, any URL, query, hash or
  `history.state`, any `console.*` call, error detail or live-region text
  other than the designed announcement and notice. AC19 test with the fake
  sync client; the `group-logging` test still passes.
- **C12 Docs.** README "Reloads, phone locks and storage" documents the
  `localStorage` key, what it holds, that it outlives the tab, the
  shared-device note and that "Hide all" (or clearing site data) removes it;
  README limits table lists every v2 cap; ADR 0027 consequences match.
- **C13 Limits tested.** Each v2 cap at max and max+1 (labels, halves,
  instruction, flags count, flag ID, flag label, `when`); the cross-reference
  check is O(blocks).

## What I will check in code mode

- gitleaks over the PR commits, semgrep on changed files, `pnpm audit`
  (no dependency change expected; any `package.json`/lockfile change is a
  finding unless justified).
- `schema-v2.ts`: strict objects, no output-changing zod methods, length
  before regex, `Set` lookups, per-type rules, surrogate checks, defensive
  refinements; `parse.ts` dispatch, mapping and lookups.
- Tests for C1-C5, C10, C11, C13 exist and assert what they claim; v1
  fingerprints identical to `main`.
- Rendering components: no HTML sinks, no file values in attributes other
  than `dir`/`lang` (validated), no inline styles, CSS quote marks static.
- `flag-store.ts`, `use-flags.ts`, `session-store.ts`: guards, codec, size
  cap, delete-on-invalid, removal on empty, boundaries test.
- Grep of the diff for `localStorage`, `console.`, `URLSearchParams`,
  `history.`, `location`, `onPageChange` and metadata construction, to
  confirm no flag leaves the device.
- README, CHANGELOG and ADR status per C12.
