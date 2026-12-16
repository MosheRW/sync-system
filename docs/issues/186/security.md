# Security review (plan): #186 inline emphasis in content schema v3

Mode: plan. Reviewed: `docs/issues/186/spec.md`, `design.md`,
`architecture.md`, ADR 0037 (Proposed), ADR 0036 and
`docs/issues/183/security.md` (C1-C10, which this plan builds on), and the
current code: `src/content/parse.ts`, `schema-v2.ts` (`FLAG_ID_PATTERN`,
`checkV2Rules`), `fetch-text.ts` (`maxBytes`), `server/headers.ts`,
`test/build-output.node.test.ts` (3 React DOM `innerHTML` sites),
`test/boundaries.node.test.ts` (`innerHTML` / `dangerouslySetInnerHTML`
bans).

**Verdict: PASS.** No critical, high or medium finding. The plan turns
untrusted strings into a bounded tree and renders it only as React text
children and two constant elements; there is no HTML string, no sanitiser,
no Trusted Types policy and no CSP change. The parser is a linear
char-code scan with the only regex applied to at most 32 characters after
a length check. Required controls E1-E10 (section 4) become part of the
plan; L1-L3 are low advisories.

## 1. Assets and trust boundaries

| Asset / boundary | Notes |
| --- | --- |
| Rich-text strings of v3 books (verse `text`, `parts[0/1]`, paragraph `text`) | Untrusted (bundled, host-mounted, `?src`). Up to 20 000 chars each, 1000 blocks a page, file capped by `maxBytes` on fetch. |
| Inline parser `src/content/inline.ts` | Runs in the browser (validator + renderer), in the Node server at startup for host-mounted books, and in the authoring aid. One implementation, so a parser bug is a bug everywhere. |
| DOM under `require-trusted-types-for 'script'` + `trusted-types 'none'` | Unchanged; React text nodes and `createElement('strong'/'em')` are not sinks. |
| Validator error detail | Shown on the error screen; must not echo file text. |
| Group sync | Untouched; #186 sends no `position.update` (#185 contract). |

## 2. Threats (STRIDE, brief)

- **Tampering / elevation (XSS):** HTML-like text, `javascript:` strings,
  or marker tricks reaching markup, an attribute, a URL or a class name.
  Mitigated by the node set {text, strong, em, note} with fixed keys,
  constant classes and text-only output (E1-E3).
- **DoS (ReDoS / quadratic work):** a 20 000-char string of `*a`, `[^`,
  `\\` or alternating runs forcing backtracking, repeated rescans or deep
  recursion; the same work at render time on every re-render of a 1000-block
  page; server startup on host-mounted books. Mitigated by one pass with a
  stack of at most two openers, a bounded `[^` look-ahead (33 chars), no
  regex over the text, depth <= 3, and memoised render (E4-E6).
- **Information disclosure:** error details built from constants plus a
  number; the parser never quotes file text (E7).
- **Spoofing (note IDs):** IDs restricted to the flag-ID ASCII shape, so no
  bidi controls or look-alikes inside a cross-reference (E8).
- **Downgrade / divergence:** a validator and a renderer that disagree on
  the grammar would let a refused shape render differently elsewhere; one
  shared parser avoids it (E9).

## 3. Findings in the plan

| # | Severity | Location | Issue | Fix |
| --- | --- | --- | --- | --- |
| L1 | Low | architecture 9 (linear-time tests, "< 50 ms each") | A wall-clock bound on shared CI is flaky and still lets an O(n^2) slip through at n = 20 000 on a fast runner. | Also assert scaling: time(40 000) / time(20 000) < ~3 on each adversarial input (or count scanner steps via an internal counter, <= c x n). Keep the absolute bound loose. |
| L2 | Low | architecture 4.1, 4.2 ("adjacent text leaves are merged") | Building text leaves one character at a time (`text += ch` with repeated new leaf objects, or `Array.concat` per char) can create high GC churn on 20 000-char inputs; repeated merges of large leaves could go quadratic if done by re-slicing. | Emit text leaves by `slice(start, end)` of the input between markers; merge only at node creation. |
| L3 | Low | architecture 5.3 (authoring aid) | Aid messages and warnings must keep quoting no input text beyond the existing truncation rules; the new header error `header "schema" must be 2 or 3` must not echo the given value untruncated. | Use the existing quote/truncate helper for any echoed value, or echo nothing. |

No critical, high or medium finding.

## 4. Required controls (part of the plan)

- **E1 Text-only rendering.** `InlineText` produces only string children,
  `<strong className={constant}>` and `<em className={constant}>` (plus the
  constant cursive class). No `dangerouslySetInnerHTML`, no `ref` DOM
  writes, no `href`/`src`/`style`/`title`/`data-*`/`id` from file text, no
  `key` derived from text (index keys). `note` renders `source` as a text
  child in #186.
- **E2 Fixed-shape nodes.** Nodes are object literals with fixed keys
  (`kind`, `text`, `children`, `id`, `source`); no property name or `kind`
  value comes from the input; no `Object.assign`/spread of input-derived
  objects.
- **E3 XSS regression tests.** Component and e2e tests as planned
  (`<script>`, `<img onerror>`, `**<b>x</b>**`, plus `javascript:alert(1)`
  and `[^n1]<svg onload=...>`): no element other than `strong`/`em` inside
  the block, `textContent` equals the input minus markers, zero CSP/Trusted
  Types violations; sample added to `trusted-types.spec.ts` `BOOKS`. The
  `build-output` count of React DOM `innerHTML` sites stays at 3.
- **E4 Linear parser.** A single forward scan over `charCodeAt`; the
  opener stack holds at most two entries; the `[^` look-ahead stops after
  33 characters or at `]`; `NOTE_ID_PATTERN` is the anchored
  `FLAG_ID_PATTERN` and is applied only after the 1-32 length check; no
  other regex touches the text except a single-character `\s` test. No
  recursion in the parser. Fuzz and adversarial tests as planned (with L1).
- **E5 Bounded tree.** Depth <= 3 is a parser invariant asserted by the
  fuzz test; `InlineText`, `plainTextOf`, `splitAtPlainOffset` and
  `firstWordSplit` recurse only over parser output.
- **E6 Bounded render cost.** Parse once per string per document
  (`useMemo` keyed on the string, or a `WeakMap`/`Map` per document), not on
  every re-render (flag toggles, repeat counts, page announcements).
- **E7 No file text in errors.** Validator details come from
  `inlineIssueMessage(code, position)` with constant text and an integer;
  `path` from `pathLabel`; no quoted substring.
- **E8 Note IDs.** `[^id]` recognised only for 1-32 chars matching
  `FLAG_ID_PATTERN`; anything else stays literal text; an ID is never used
  as an object key (use `Map` in #184) or in a selector/DOM id.
- **E9 One parser, total.** `parseInline` never throws on any string
  (including lone surrogates and `\0`); the validator, renderer, server
  startup and aid use the same function; the renderer renders literal on
  issues and never relies on prior validation.
- **E10 v3 only.** v1/v2 strings never reach `parseInline` (component
  tests as planned); a `[1, 2]` reader still refuses v3. No
  `updatePosition` from rendering (component test as planned).

## 5. What I will check in code mode

- E1-E10 against the diff; `inline.ts` read line by line for any regex over
  the full text, nested loops over the input, or recursion; `InlineText`
  for any attribute taken from a node.
- The fuzz, adversarial and XSS tests exist and run; `trusted-types.spec.ts`
  includes the new sample; `build-output` innerHTML count unchanged.
- `headers.ts` byte-identical; no new dependency; gitleaks, semgrep on the
  changed files, `npm audit --audit-level=high`.
