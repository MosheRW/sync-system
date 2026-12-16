# Spec: #186 feat(reader): bold and italic inline emphasis in book content

Issue: https://github.com/MosheRW/sync-system/issues/186
Stack: #183 (bottom) -> #186 -> #184; merge bottom-up. Stacked on #183.

## Problem
Book content strings are plain text, so an author cannot emphasise a word or
phrase. Content needs bold and italic, without allowing raw HTML (the #21
Trusted Types CSP stays intact).

## Decisions (settled by the user, final)
1. Repo: main repo.
2. Syntax: a small markdown-like subset inside content strings: `**bold**`,
   `*italic*`, combinable (bold+italic), `\*` as a literal asterisk. The #184
   note marker `[^note-id]` is parsed by the SAME inline parser. Output is
   built as safe text spans through DOM construction, never raw HTML.
3. One content-schema bump to v3 shared by #186 and #184. v1/v2 books and
   their fingerprints are unchanged. Older readers refuse v3 with the
   existing unsupported-version error. Whichever issue in the stack first
   needs the bump (#183 if Gate 1 picks a per-book option, otherwise #186)
   introduces v3; the others reuse it.
4. The authoring CLI (#125, `apps/reader/tools/author`) passes the syntax
   through and validates it (for example unclosed `**`, unknown note id).
5. Hebrew italic: Latin keeps real italic. Hebrew "italic" renders as a
   distinct style (lighter weight or secondary colour; the designer picks),
   with no synthesized slant and no new font.

## User stories
- As a book author, I want to mark words bold or italic in the content, so
  that the reader shows emphasis.
- As a reader (including Hebrew readers), I want emphasis to be visible in
  my script, so that I notice what the author stressed.

## Acceptance criteria
- [ ] `**x**` renders bold, `*x*` renders italic, `***x***` and nested forms
      render both; `\*` renders a literal `*`. Unit tests cover each form.
- [ ] Emphasis is built as DOM text nodes/elements (`<strong>`/`<em>` or
      spans); a content string containing `<script>`/HTML renders as literal
      text. No `innerHTML`; no CSP violation in a browser test.
- [ ] The inline parser also recognises `[^note-id]` and exposes it as a
      distinct token (rendering is done by #184); covered by unit tests.
- [ ] Malformed input (unclosed `**`, lone `*`) never throws at render time:
      it renders as literal text. A test covers this.
- [ ] Hebrew text: bold works; "italic" shows the designed distinct style
      (no slant, no new font), still readable and within contrast tokens.
      Latin/Arabic follow their designed styles. Verified on invented
      fixtures in a browser test.
- [ ] The schema validator accepts the syntax in v3 books only; v1/v2 books
      load, render and fingerprint exactly as before (regression test with
      the existing fixtures). Asterisks in v1/v2 text stay literal.
- [ ] A reader that supports only up to v2 refuses a v3 book with the
      existing unsupported-version error (test).
- [ ] Emphasis markers are not part of text length checks twice: limits
      (ADR 0004/0028) apply to the raw string including markers, and the
      rule is documented.
- [ ] Copy/fingerprint: the fingerprint is computed from the raw string
      (markers included, deterministic); documented in the ADR.
- [ ] Emphasis works inside verse text, prose, and `parts` halves, and with
      the first-word highlight and quote handling, without breaking the
      layout or RTL direction (tests with invented text).
- [ ] The authoring CLI keeps the syntax unchanged and reports clear errors
      for unclosed `**`/`*`, dangling `\`, and (once #184 exists) unknown
      note ids; tests cover each.
- [ ] Group sync, page count and page order are unchanged.
- [ ] Docs: ADR for the v3 syntax and rendering, `docs/conventions.md`
      updated, short design note. All fixtures use invented text.

## Out of scope
Notes UI and sync (#184), other markdown (links, lists, headings), raw HTML,
new fonts, changing v1/v2 behaviour, layout changes (#183).

## Open questions (with recommendations)
1. Which fields accept the syntax? Recommendation: verse text, prose text,
   `parts` halves, and note text (#184); not headings, labels, titles or
   book metadata (they stay plain text, markers rejected by the validator).
2. Do repeat counts, first-word highlight, and quotes interact? Recommendation:
   they apply to the rendered text unchanged; the first-word highlight is
   computed on the plain text under the markers and wins over emphasis style
   on that word.
3. Do limits count markers? Recommendation: yes, raw string length (simple,
   deterministic, same as the fingerprint).
4. Where does v3 get introduced if #183 does not need it? Recommendation:
   this issue; the architect confirms after Gate 1 of #183.
