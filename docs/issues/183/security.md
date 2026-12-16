# Security review (plan): #183 spread layout (schema v3) and theme setting

Mode: plan. Reviewed: `docs/issues/183/spec.md`, `design.md`,
`architecture.md`, ADR 0036 (Proposed), ADRs 0004/0006/0027/0028 by
reference, and the current code the plan touches:
`apps/reader/index.html`, `server/headers.ts` (CSP + Trusted Types),
`server/static-files.ts`, `server/run.ts` (`mountedBookPath`, `addMounted`),
`src/content/parse.ts`, `limits.ts`, `metadata.ts`, `repeat.ts`,
`src/flags/use-flags.ts`.

**Verdict: PASS.** No critical, high or medium finding. The plan adds no
new sink, no CSP change, no dependency, no protocol message and no server
code. The one new script is same-origin, static and constant; the one new
storage key is exact-match validated on both read paths. Required controls
C1-C10 (section 4) become part of the plan; L1-L3 are low advisories.

## 1. Assets and trust boundaries

| Asset / boundary | Notes |
| --- | --- |
| Content files (bundled, host-mounted, `?src`) | Untrusted. v3 adds one enum field `layout` at three levels. Parsed by the strict zod schema + rule pass. |
| v3 leader metadata (group) | Untrusted peer value; only `schemaVersion` range changes (`[1, 3]`). Unchanged code path in `compare.ts`/`metadata.ts`. |
| Page CSP (`script-src 'self'`, `require-trusted-types-for 'script'`, `trusted-types 'none'`) | Unchanged. The new `/theme-init.js` must fit it as is. |
| Served file map (`loadStaticFiles` + mounted files) | Only source of served bytes. Mounted books/fonts live under `/assets/books/` and `/assets/fonts/` with hash names and `addMounted` refuses clashes, so a host mount cannot shadow `/theme-init.js`. |
| `localStorage` `reader:v1:theme` | Same-origin, display-only value. Anyone who can write it already runs script on the origin. |
| DOM attributes `data-theme`, `data-last-line`, `data-justify-target` | Constant names and constant values only. |
| Group sync (`position.update`) | Not touched; #185's `keepFinished` rule depends on #183 sending none. |

## 2. Threats (STRIDE, brief)

- **Tampering / elevation (content):** a crafted v3 file smuggling an
  unknown field, a prototype key, or a `layout` value that reaches a class
  name or selector. Mitigated by strict objects at every level, `z.enum`
  with no transform, and class names chosen from constants (C1-C4).
- **Tampering (script surface):** a second classic script widens what runs
  before the app. It is a static same-origin file, so only someone who can
  change `dist/` (already full control) can change it. It must stay sink-free
  and not grow into a general bootstrapper (C6, C7).
- **Tampering (storage):** a junk or oversized `reader:v1:theme` value, or a
  cross-tab `storage` event carrying one. Exact `light`/`dark` match on every
  read path, constant attribute values (C5, C8).
- **Information disclosure:** the theme reveals a display choice only; it is
  never sent (no `updatePosition`, no request). Banner text is file text
  already shown on the page.
- **DoS:** a 1000-block page re-measured on every resize/font event; a
  `ResizeObserver` feedback loop if the pass ever changed sizes. Alignment
  does not change line boxes; the pass is O(text nodes) (C9, L2).
- **Downgrade:** a v3 file with a v2-only gate left at `=== 2` would drop
  flags (`when`) or repeat counts silently; not a security boundary, but
  `when`-hidden content would show. Covered by C3.

## 3. Findings in the plan

| # | Severity | Location | Issue | Fix |
| --- | --- | --- | --- | --- |
| L1 | Low | architecture 4.6, 6 (`build-output.node.test.ts`) | The build-output test should pin the exact `<script>` tag, not only its `src`: an added `async`/`defer`/`type` or a second classic script would change ordering or widen the surface silently. | Assert the built `index.html` holds exactly one non-module script, byte-equal to `<script src="/theme-init.js"></script>`, before the first stylesheet and before `<!--reader-fonts-->`'s output; and that `dist/theme-init.js` is byte-equal to `public/theme-init.js`. |
| L2 | Low | architecture 4.4 step 3 | `ResizeObserver` + `document.fonts` `loadingdone` can fire in bursts on a 1000-block page. Not exploitable (author controls only the content), but a slow device could stall. | Run the pass only when the article's inline size actually changed (compare to the last value) and coalesce font events to one pass per frame-free tick (still before paint). |
| L3 | Low | ADR 0036 E1 / README | The key name and the "never sent" claim are user-visible privacy promises. | README states the key, its two values, that nothing else is stored for the theme, and how to clear it (already planned; keep it in the `readme.node.test.ts` check). |

No critical, high or medium finding.

## 4. Required controls (part of the plan)

- **C1 Strict v3 at every level.** `schema-v3.ts` objects are `strict`
  (document, page, every block type, flags); `layout` is
  `z.enum(['standard','spread'])` with no `default`, `catch`, `transform` or
  `preprocess`; `layout` on `instruction` and in any v1/v2 file is refused
  as an unknown field. Tests for each.
- **C2 Exact dispatch kept.** `parse.ts` keeps exact `version === 1/2/3`
  dispatch with the final `schema-version-unsupported` fallback; no `>= 3`
  branch. A `[1, 2]` range still refuses v3 (test exists in the plan).
- **C3 Every v2-only gate accepts v3.** All `schemaVersion === 2` checks
  (`repeat.ts`, `use-flags.ts`, and any other found by grep in `src/` and
  `server/`) become `>= 2`, and the v2 rule pass (flag IDs, `when` declared,
  `repeat` cap, counted verses 256) runs on v3. A test: a v3 file with a
  `when` on an undeclared flag is refused, and a v3 block hidden by a flag
  stays hidden.
- **C4 No file text into classes, selectors or styles.** The layout value
  maps to a class through a constant lookup (`spread` -> `styles.spread`),
  never string concatenation; the last-line hook selects only
  `[data-justify-target]` (constant); no `style` attribute built from file
  values.
- **C5 Theme values are constants.** `applyTheme` only calls
  `setAttribute('data-theme', 'light'|'dark')` / `removeAttribute` with
  literal arguments chosen by a `switch`, never the stored string itself.
  `theme-init.js` compares with `===` and passes the literal it matched
  (equivalent; keep it that way).
- **C6 `/theme-init.js` stays sink-free and tiny.** No `innerHTML`,
  `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `Function`,
  `setTimeout(string)`, `import()`, `createElement('script')`, no
  `src`/`href` assignment, no network. The build-output test greps for these
  names and caps the file size (for example 512 bytes).
- **C7 No CSP or Trusted Types change.** `server/headers.ts` byte-identical;
  the e2e `guard` fixture asserts no CSP / Trusted Types violation on load
  with each stored theme value. No inline script, hash or nonce.
- **C8 Every read path validates.** `theme-store.read()` and the `storage`
  event handler both go through the same exact-match function (the handler
  must not use `event.newValue` directly); invalid values are removed; a
  throwing storage is caught on read, write and remove.
- **C9 No sync side effects.** No call to `updatePosition` (or any sync
  client send) from theme, layout, banner or the last-line pass; the planned
  component test asserts it.
- **C10 Boundaries test.** `localStorage` access confined to
  `session-store.ts` (via `safeLocalStorage`) and `public/theme-init.js`;
  `theme-init.js` reads only the literal `reader:v1:theme` and never writes.

## 5. What I will check in code mode

- C1-C10 against the diff; grep for `schemaVersion === 2`, `innerHTML`,
  `dangerouslySetInnerHTML`, string-built class names or selectors.
- `index.html` and the built `dist/index.html` script order; `theme-init.js`
  content and size; `headers.ts` unchanged.
- The v3 fingerprint vector and that v1/v2 vectors are byte-identical.
- No new dependency (`package.json`, lockfile); gitleaks and semgrep on the
  changed files; `npm audit --audit-level=high`.
