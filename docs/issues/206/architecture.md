# Architecture: #206 pin the reconnect glow and announcement (fast path)

Layout: monorepo. Touches `apps/reader` (test only) and `docs/`. No submodules.
Checks: `npm test -w apps/reader` (vitest), lint, typecheck as in the package scripts.
Decisions: none open. Docs impact: `docs/issues/184/design.md` (F6). Docker impact: none.

## Finding: current behaviour matches the user's decision
No product change is needed. Verified in the code:
- `apps/reader/src/group/use-group-notes.ts:279` `watching = kind === 'member' && status === 'active'`.
- Lines 287-328: when `state.changes.id` changes and `watching` is true, each changed note
  gets a glow (`NOTE_GLOW_MS`) and one coalesced polite announcement
  (`createNoteAnnouncer`, 1 s window). When `watching` is false the change is marked
  handled silently.
- On reconnect the client sets `status: 'active'` and the new position in one update
  (`packages/client/src/client.ts` `#admitted`), and `notes/state.ts` keeps `leader`
  across the rejoin. So `watching` is already true when the diff lands: glow + one
  announcement. A late join has no earlier leader state, so no diff items: silent.
- The existing D3 test does not cover this: it follows while still `rejoining`.

So the scope stays a test and docs change. If a new test fails, that is a real
regression: the engineer returns BLOCKED and does not patch product code.

## Approach
Add two tests to `apps/reader/test/group-notes.test.tsx`, reusing `asMember`, `title`,
`live`, `FakeSyncClient.setGroup` and fake timers as in the existing "applies leader open
and close" test. Resume the member with one `client.setGroup(...)` call that sets
`status: 'active'` and the new position together (not `follow` after `rejoining`).
Alternative rejected: a client-level test in `packages/client` (already covered there;
the gap is the hook's effect order).

## Files
- Modify `apps/reader/test/group-notes.test.tsx`: two new `it` cases in `describe('member ...')`.
- Modify `docs/issues/184/design.md`: F6.1 (and F6.2 untouched).
- Modify `docs/issues/206/STATE.md`.

## Test plan (maps to acceptance criteria)
1. `glows and announces once when the member resumes after the leader changed a note (#206)`:
   - `asMember(v3(0, []))`; enable fake timers (`setTimeout`, `clearTimeout`, `Date`).
   - `act(() => client.setGroup({ status: 'rejoining', ... }))` (away).
   - One `act`: `client.setGroup({ ...active group, status: 'active', hasPosition: true, position: { v: 3, pageIndex: 0, notes: [1] } })`
     (build it from the fake's current group, as `follow` does).
   - Assert the wind row is expanded, has class `glow`; advance 1000 ms; `live()` is
     exactly `The leader opened note 2: The wind.`; the live region was written once
     (spy/observe text changes, or assert text equals and no second message after
     advancing a further 2000 ms).
   - Assert glow clears after the glow window.
2. `a late join stays silent: no glow, no announcement (#206, F6)`:
   - `asMember(v3(0, [1]))`; fake timers; advance 2000 ms.
   - Assert no row has class `glow` and `live()` does not match `/leader (opened|closed)/`.
   (Extends the existing late-joiner test by also checking glow and timers.)
3. Mutation check by the engineer (not committed): change `watching` to ignore `status`
   or call the resume via `rejoining` first; test 1 must fail. Report the result in the PR.

Acceptance criteria 1 and 2 are covered by tests 1 and 2. Criterion 3 by the docs chunk.

## Docs
`design.md` F6.1: replace "silently ..." with: late join is silent; on reconnect, notes the
leader changed while the member was away glow and are announced once (user decision
2026-12-10, "Glow + announce", #184 Q3, pinned by #206). Keep the page announcement mention.

Security-sensitive: no (test and docs only; no input handling, contracts or dependencies).
Implementer model: sonnet — follows existing tests in the same file, 1 test file + 1 doc, no contract or dependency change.

## Implementation chunks
1. `test(reader): pin reconnect glow and one announcement for leader note changes`
2. `test(reader): pin that a late join stays silent for notes`
3. `docs(design): record the reconnect glow and announcement in F6.1`
