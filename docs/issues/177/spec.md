Issue: https://github.com/MosheRW/sync-system/issues/177

Depends on #176 (reader fonts; this issue is stacked on branch `feat/176-reader-fonts`).

## Problem / motivation
The reader image only serves what was baked in at build time: books are validated and indexed by the vite plugin (`apps/reader/plugins/library.ts`, ADR 0005), and the only runtime source is a `?src` fetch (ADR 0006). Operators who run the published image cannot add their own books or fonts without rebuilding it. They want to point the image at a folder on the host machine (bind mount), not inside the image.

## User decisions already made
- The reader must load resources from a host folder bind-mounted into the container, with no image rebuild.
- Resources: BOTH book content (JSON content files, schema v1/v2 per ADR 0004 / 0028) AND extra font files.
- Merge with bundled books is configurable through a `READER_*` env variable: "add" (bundled + mounted shown together) or "replace" (only mounted books). Architect proposes names and defaults. In "add" mode a content-ID collision needs a defined rule (proposal: mounted overrides bundled).
- Mounted content gets the same validation as build time (zod, strict schema, size caps) at runtime. Invalid files are reported, never crash the server.
- Mounted fonts plug into the font mechanism from #176 (ADR 0034 keeps the font list open for this). Fonts are served by the reader itself, never fetched from the host by third parties; CSP stays strict.
- Not mounted: the reader behaves exactly as today.

## User stories
- As an operator, I want to bind-mount a folder of content JSON files into the reader container, so that my own books appear without rebuilding the image.
- As an operator, I want to choose whether mounted books are added to or replace the bundled ones, so that I can run a curated library.
- As an operator, I want to mount extra font files, so that readers can use fonts that are not bundled.
- As an operator, I want clear reports about invalid or rejected files, so that I can fix my folder without reading server crashes.
- As a security-minded operator, I want the mount to be read-only and confined, so that a bad file or link cannot expose the rest of the host or container.

## Acceptance criteria
- [ ] A documented env variable names the in-container content folder (e.g. `/content`); when it is unset or the folder is absent/empty, the reader behaves exactly as before (existing tests unchanged and passing).
- [ ] Valid v1 and v2 content JSON files in the mounted folder appear in the library without rebuilding the image.
- [ ] A documented env variable selects the merge mode `add` or `replace`; the default is defined in the architecture plan and documented.
- [ ] In `add` mode, a mounted book whose content ID equals a bundled one overrides it (or the rule the architect decides), and the collision is logged.
- [ ] In `replace` mode only mounted books are listed; the bundled books are not.
- [ ] Each mounted content file is validated at runtime with the same strict zod schema and size caps as build time; a file that is invalid, oversized, or not JSON is skipped and reported (server log with file name and reason, and visible to the operator in a documented way), and the server keeps running.
- [ ] Path traversal (`..`, encoded variants, absolute paths) cannot read outside the mounted folder; covered by tests.
- [ ] Symlinks that resolve outside the mounted folder are not followed; covered by tests.
- [ ] Per-file and total file-count/size limits exist for content and fonts and are tested.
- [ ] The reader only reads from the mount (works with `:ro`) and never writes to it; works as `USER node` in the image.
- [ ] Font files in the mounted fonts folder (formats and folder as decided by the architect) are registered through the #176 mechanism, are served by the reader from its own origin, and are selectable like bundled fonts.
- [ ] CSP is unchanged in strictness (no new third-party origins); a test asserts the headers.
- [ ] Files changed on the host after start: behavior (picked up live or on restart) is defined, documented, and tested.
- [ ] README and compose docs include a bind-mount example (e.g. `volumes: - ./my-books:/content:ro`) covering books, fonts, merge mode, and file permissions for `USER node`.
- [ ] A new ADR records the runtime content source, merge mode, and security controls; it is consistent with ADR 0005, 0006, 0028 and 0034.
- [ ] CHANGELOG entry and tests (unit + e2e or container smoke) for the above.

## Out of scope
- Writing, uploading, or editing content from the UI.
- Remote or network content sources beyond the existing `?src` fetch.
- Changing the content schema.
- Hot-reload UX in the browser beyond what the architect defines.
- Hosting fonts from third parties.

## Open questions
1. Env variable names and defaults (content folder, fonts folder or subfolder, merge mode); default mode `add` or `replace`?
2. Layout: one folder with `books/` and `fonts/` subfolders, or two mount points?
3. Collision rule in `add` mode: mounted overrides bundled (proposed), or bundled wins, or reject both?
4. Are changes picked up live or only at container start?
5. Size limits: per file and total, for content and for fonts.
6. Font formats accepted (woff2 only, or also woff/ttf/otf) and how a mounted font gets its display name and script coverage.
7. How are rejected files reported to the operator: logs only, or also a status endpoint/page?
8. Is a mounted-books list exposed to the client through a generated index endpoint (the build-time plugin cannot produce it)?
