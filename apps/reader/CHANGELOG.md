# @mosherw/sync-system-reader

The reading app has its own version, outside the packages' release group,
and is never published to npm. This file is written by hand with each
reader release ([ADR 0023](../../docs/decisions/0023-reader-version-tag-and-image.md),
[`docs/versioning.md`](../../docs/versioning.md)).

## 1.1.0

Upgrading from 1.0.0:

- The default look changes: the reader bundles Noto Sans Hebrew and Noto
  Serif Hebrew and bold is weight 700 (was 600). `READER_FONTS=system`
  gives the system fonts back (bold stays 700). No setting has to change.
- The image's licence label is now `GPL-3.0-only AND OFL-1.1` (the bundled
  fonts are under the SIL OFL 1.1); licence-policy scanners may flag the
  OFL.
- The image sets `READER_RESOURCES_DIR=/resources`. Without a folder
  mounted there nothing changes.
- A 1.0.0 reader refuses content schema version 2 and 3 books ("needs a
  newer app"), and a 1.0.0 member can't follow a leader reading one:
  update every reader of a group together.
- Books with `repeat`, counted sections or notes need the sync app's
  `maxMessageBytes` to be at least 1400.
- The Finished button needs a sync server with #185, which is not in sync
  server 1.1.0 (it waits for the next server release). Against a 1.0 or
  1.1 server the button stays hidden and everything else works.

Changes:

- Content schema version 2 (#123,
  [ADR 0028](../../docs/decisions/0028-content-schema-v2-verses-and-flags.md)):
  verse blocks (label, one text or two parts shown as `A – B`), instruction
  lines, the display options `firstWordEmphasis`, `quoteMarks` and `justify`
  (document, page or verse; closest wins), and flags with `when` for blocks
  shown only when the reader turns a flag on.
- Content schema version 3 (#183, #186, #184, #190): the app reads versions
  1 to 3; version 1 and 2 files are unchanged and keep their fingerprints.
  Version 3 (its fields and limits, and group position version 3) is final
  with this release
  ([ADR 0036](../../docs/decisions/0036-content-schema-v3-layout-and-theme-setting.md) D1,
  [ADR 0038](../../docs/decisions/0038-page-notes-in-schema-v3-and-on-the-group-position.md) G1,
  [ADR 0040](../../docs/decisions/0040-counted-sections-in-schema-v3.md) F1);
  later fields need version 4.
- Spread reading layout (#183, version 3,
  [ADR 0036](../../docs/decisions/0036-content-schema-v3-layout-and-theme-setting.md)):
  a book, page or block opts in with `"layout": "spread"`: full justify
  including the last line (a last line shorter than half the line stays at
  the start side), 0.5vmin extra word spacing, 150% text from 430px up, a
  viewport-relative gap between blocks, a 567px column with 4vw padding, two-
  part verses spread across the line, and a centred banner with the book
  title and the page's first heading. Books without `layout` look exactly as
  before.
- Bold and italic in version 3 books (#186,
  [ADR 0037](../../docs/decisions/0037-inline-emphasis-in-content-schema-v3.md)):
  verse text, both verse halves and paragraphs take `**bold**`, `*italic*`
  and `***both***`, with `\*`, `\\` and `\[` for the literal characters.
  Bold is weight 700; italic never slants: upright, muted and slightly
  tracked (colour only in Arabic and other cursive scripts). A version 3
  book with a broken marker is refused with its page, block and position;
  headings, instructions, labels and titles stay plain. Rendered as React
  elements only, no CSP change. Version 1 and 2 books are unchanged.
- Page notes (#184, version 3,
  [ADR 0038](../../docs/decisions/0038-page-notes-in-schema-v3-and-on-the-group-position.md)):
  a page takes up to 20 `notes` (`id`, a plain one-line `title`, a `text`
  with bold and italic), linked from verse and paragraph text with
  `[^id]` markers that show as the note's number. Notes are listed under
  the text, collapsed, numbered by first marker; a marker opens and
  focuses its note and "Back to the text" returns to it. A marker to a
  missing note, or inside a note, refuses the book with its page, block
  and field.
- Counted sections (#190, version 3,
  [ADR 0040](../../docs/decisions/0040-counted-sections-in-schema-v3.md)):
  a `section` block groups blocks recited `repeat` times as a whole (2 to
  1000), with one repeat counter after its last block, a thin line in the
  margin along it, and the counter named by its `label`, its first heading
  or "section n". Nested sections, a verse `repeat` or a `when` inside a
  section are refused with their page, block and inner block.
- Repeat counter (#124,
  [ADR 0032](../../docs/decisions/0032-verse-repeat-counts-on-the-group-position.md)):
  a verse with `repeat` (2-1000, schema version 2) shows a `c/N` badge that
  counts each tap up to `N`, with a Reset. On your own the count is in
  memory only. In a group the leader counts and every member sees it live;
  the counts travel in a new group position version
  `{ "v": 2, "pageIndex", "counts" }`, sent only for books with `repeat`
  (other books still send exactly `{ "v": 1, "pageIndex" }`). Sections and
  verses with `repeat` share one ordinal list in `counts` and one cap of
  256 per file; sections need no new position version and no server
  change.
- Notes in a group (#184): the leader's open notes are everyone's, a
  member may open or close one on their own screen until the leader
  changes it, and a page change closes them all; a member gets a short
  notice with a "Show" button when the leader opens a note out of view. A
  note the leader changed while a member was away glows and is announced
  once when the member reconnects; joining late applies the open notes
  silently (#206).
- Group position version 3 (#184): books with notes send
  `{ "v": 3, "pageIndex", "counts"?, "notes" }` (the open note indexes of
  that page, at most 1375 bytes); books without notes send v1 or v2
  exactly as before. A note change is a same-page update and keeps
  members' "Finished" marks.
- Finished button (#185,
  [ADR 0039](../../docs/decisions/0039-finished-flags-on-the-group.md)):
  in a group, members get a "Finished" toggle in the page bar while they
  are on the group's page; the leader sees "n/t finished" there and in the
  Group panel, never who, and hears "Everyone has finished this page."
  once per page. The leader turns it on or off for the group ("Finished
  button for members", on by default). Flags reset when the leader turns
  the page; repeat-counter taps on the same page keep them. Needs a sync
  server with #185; on a 1.0 or 1.1 server the button is hidden.
- Theme control (#183): every reading header has a button that cycles
  system, light and dark. The choice is kept on the device under
  `reader:v1:theme` (only `light` or `dark`; system stores nothing), applies
  to every screen before the first paint through the same-origin script
  `/theme-init.js` (no CSP change), and is never sent.
- Web fonts (#176,
  [ADR 0034](../../docs/decisions/0034-reader-web-fonts-and-delivery-modes.md)):
  Noto Sans Hebrew for the interface and Noto Serif Hebrew for book text
  (SIL OFL 1.1), bundled and served by the reader itself (about 71 KB for
  all eight files, Hebrew with niqqud and cantillation, and Latin). Their
  licence texts are served at `/fonts/<slug>/OFL.txt`; the image label is
  now `GPL-3.0-only AND OFL-1.1`. `--weight-strong` is now 700 (was 600):
  only 400 and 700 are shipped.
- A **Sections** button and a What to show sheet for books with flags; a page
  whose blocks are all hidden says so and offers to show them. Flag choices
  are kept per book in `localStorage`
  ([ADR 0027](../../docs/decisions/0027-reader-flag-choices-in-local-storage.md)),
  outlive the tab, and are never sent to a group.
- The group components' `Dialog` moved to `src/components/Dialog.tsx`.
- New setting `READER_FONTS=self|google|system` (default `self`): `google`
  loads the same fonts from Google Fonts and widens only the CSP's
  `style-src` (to `https://fonts.googleapis.com/css2` only, #180) and
  `font-src` (`https://fonts.gstatic.com`); it sends visitors' IP
  addresses to Google. `system` uses the system fonts as before. Any
  other value is a `Config error`. A build without `dist/font-index.json`
  fails to start with a `Startup error`.
- Your own books and fonts (#177,
  [ADR 0035](../../docs/decisions/0035-reader-host-mounted-books-and-fonts.md)):
  the production server reads `books/<namespace>/<slug>.json` and
  `fonts/<Family_Name>-<weight>.woff2` once at startup from a folder
  mounted read-only at `/resources` (`READER_RESOURCES_DIR`, the image's
  default). `READER_RESOURCES_MODE=add|replace` (default `add`) lists them
  next to or instead of the bundled books; `READER_FONT_UI` and
  `READER_FONT_READING` pick the fonts by family name. Symlinks are
  refused; reading stops at 500 books / 32 MiB and 20 fonts / 16 MiB.
  Everything in the folder is public. `/health` shows the counts when a
  folder is mounted; without one nothing changes.
- The library index is now injected into `index.html` (`#reader-library`)
  and checked again in the browser; a loaded book must carry the requested
  content ID.
- Authoring aid (#125):
  `pnpm --filter @mosherw/sync-system-reader author <file.txt>` turns verse
  text in a simple line format (header lines, `#` headings, `>`
  instructions, `[label]`, `A | B` two-part lines, `@flag`, `xN` repeat
  counts, `!quotes`-style options, `---` page breaks) into a schema
  version 2 file, or version 3 with a `schema: 3` header line, checked
  with the reader's own parser. Errors name the input line; nothing is
  written unless the conversion succeeds. A local, offline command: not
  part of the app or the image. See "Authoring aid" in the README.
- Bold and italic in the authoring aid (#186): a `schema: 3` book reports
  emphasis mistakes with their line and column.
- Notes in the authoring aid (#194): in a `schema: 3` book a line
  `^<id> <title> | <text>` adds a note to its page, linked from `[^id]` in
  the page's verses. Every unknown marker, repeated id, marker inside a
  note, malformed or misplaced note line is an error on its line; a note
  no marker names is a warning. `\^` writes a verse that starts with `^`.
  Books without notes convert to the same bytes as before.
- Counted sections in the authoring aid (#195): in a `schema: 3` book a
  line `::: x<N> [@flag] [| label]` opens a counted section and a line
  `:::` closes it; the blocks between are its children. A nested section,
  a page break inside, an empty or unclosed section, and a child's own
  `x<N>` or `@flag` are errors on their lines; the reader's own checks
  (repeat range, label, flag) land on the `:::` line. `\:::` writes a verse
  that starts with `:::`. Books without sections convert to the same bytes
  as before.
- New samples: `samples/verses-he` (public-domain Psalms in Hebrew and
  Psalm 23 in the King James Version), `samples/repeat-he` (Psalm 136 in
  Hebrew) and `samples/pointed-he` (Genesis 1:1-5 with niqqud and
  cantillation, mixed Hebrew and English).
- The reader now builds with Vite 8.3.7 or later, which fixes remote code
  execution through a network-exposed development server
  (GHSA-p4f5-76q4-ffq7). The image never runs the Vite development
  server, so this is a hardening update for anyone running `pnpm dev`.

## 1.0.0

First public release of the reading app as a Docker image,
`ghcr.io/mosherw/sync-system-reader` (mirror
`docker.io/moshewin/sync-system-reader`), tags `1.0.0`, `1.0`, `1` and
`latest`, for `linux/amd64` and `linux/arm64`. Git tag `reader-v1.0.0`. The
[README](README.md) says how to run it.

- `/health` now answers JSON `{"status":"ok","version":"1.0.0"}` (it was the
  text `ok`); it is still liveness only, with no `/ready`.
- The image carries the OCI labels (`source`, `licenses`, `title`,
  `description`, and `version` and `revision` from the release) and the
  `LICENSE` file in `/app`.
- The sync client's default `appVersion` (`READER_SYNC_APP_VERSION` unset)
  is now `1.0.0`.
