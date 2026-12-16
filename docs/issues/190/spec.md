# Spec: feat(reader): repeat counter for a whole section, not only a verse (#190)

Issue: https://github.com/MosheRW/sync-system/issues/190
Downstream: MosheRW/sync-system-Hanukca#5 (PR #6), blocked on this issue.

## Problem / motivation
The repeat counter from #124 (ADR 0032) counts one `verse` block. Some texts are
recited N times as a whole passage (several blocks). Example: one page with two
passages, each recited 7 times (all 7 of the first, then all 7 of the second).
Today the only options are a counter on one arbitrary verse, which reads as
counting that verse, or duplicating the passage N times. A downstream book needs
this to go from 25 pages to 12.

## Decisions already taken (not open)
- The schema change goes into the SAME content schema v3 bump started by ADR 0036
  (#183) and extended by #186 (ADR 0037) and #184 (ADR 0038). One bump, no v4.
- Section repeat counts travel on the leader position channel as in ADR 0032. No
  server change expected; the position stays opaque to the server.
- It must respect the #185 contract (PR #188, ADR 0039): any position update that
  is not a page change must set `keepFinished`, or it clears members' finished flags.
- Its own ADR (next free number) records the schema form and limits.

## User stories
- As a reader, I want a passage recited N times shown once with one counter, so that
  I do not page through N copies and I see how many times I have recited it.
- As a content author, I want several counted sections on one page, each with its
  own N, so that a page can hold consecutive recited passages.
- As a group leader, I want to tap to advance a section's count, so that every
  member sees the same count.
- As a late joiner, I want to see each section's current count on joining, so that
  I know where the group is.

## Acceptance criteria
- [ ] Content can mark a section (a run of consecutive blocks on one page) as recited
      N times, N an integer in the range the ADR fixes (ADR 0032 uses 2-1000).
- [ ] A page can hold several counted sections, each with its own N and its own count.
- [ ] Each counted section shows one badge `c/N`, with #124 behaviour: +1 per tap,
      stops at N, done state, Reset.
- [ ] The badge has an accessible name derived from the section (see open question 3),
      not "verse n"; it is keyboard operable, like the #124 badge.
- [ ] Solo: counts are kept in memory and survive page turns.
- [ ] Group: only the leader's taps count; members and late joiners see the current
      counts of all sections; taps made offline are sent when the connection returns.
- [ ] Any non-page-change position update from section counting sets `keepFinished`
      (ADR 0039), and a test proves members' finished flags survive a section tap.
- [ ] Section counts and verse counts coexist in one group position; the ADR states
      the ordinal space, the cap on counted items per file, the largest position
      payload and the `maxMessageBytes` floor, and the validator enforces the cap.
- [ ] The schema change is part of schema v3 (same bump as #183/#186/#184); the
      validator rejects malformed sections (bad N, empty or cross-page range, overlap,
      nesting) with a clear error.
- [ ] Older readers: a book using sections is refused with the existing
      `unsupported-schema` / `different-version` behaviour; a v3 book without sections
      is unaffected. Verified by test.
- [ ] Interaction with verse-level `repeat`, flags/`when`, and hidden blocks is defined
      in the ADR and covered by tests (open questions 4-5).
- [ ] No server change (`apps/server` untouched).
- [ ] Docs: content format doc, the ADR, `docs/conventions.md` if needed, the roadmap.
- [ ] Fixtures use invented text only; no liturgical or Sefaria text in this repo.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` pass.

## Out of scope
- Server or sync-protocol changes.
- Floating or per-page counter variants; counters not tied to a section.
- Nested counted sections (recommended: forbid in the validator).
- The downstream book (sync-system-Hanukca#5): its own run after an upstream sync.
- Auto-advancing pages when a count completes.

## Open questions for Gate 1 (recommendation each)
1. Section shape: wrapper block with child blocks, or start marker plus range? Recommend
   a wrapper block (`section` with `repeat` and `blocks`): explicit range, simple
   validation, cannot cross pages. Final call is the ADR's.
2. Badge placement, start or end? Recommend the end of the section (where a recitation
   finishes and the reader taps); final call to the designer.
3. Accessible name: optional `label` field, falling back to the section's first heading,
   then "section n". Recommended.
4. Verse-level `repeat` inside a counted section: recommend forbid (validator error);
   two counters on the same text is ambiguous.
5. Flags/`when` and hidden blocks: recommend `when` allowed on the section wrapper only,
   not on blocks inside a counted section; a hidden section shows no badge but keeps its
   ordinal slot (stable ordinals). Confirm?
6. Ordinals: recommend one shared ordinal space and `counts` array for verses and
   sections, in document order, so ADR 0032's position shape extends naturally.
7. Cap per file: recommend keeping ADR 0032's 256 counted items as one shared cap
   (verses plus sections).
