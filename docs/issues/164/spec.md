# Spec: #164 chore: small pre-existing findings from #150/#152/#151 reviews

Issue: https://github.com/MosheRW/sync-system/issues/164
Path: fast. Change type: chore. Stacked on #163 (branch `build/163-ws`); merge bottom-up.

## Problem
Three small findings from the #150/#152/#151 reviews, already on main.

## Acceptance criteria
- [ ] AC1 (a): Lockfile resolves `minimatch` >= 11.0.7 everywhere (was 11.0.0-11.0.6 via eslint; GHSA-cf2h-pxjq-68xw plus 2 moderate advisories). Dev-only lint tooling. The architect may fold this into #163's lockfile refresh; if so, this AC is met by that change and verified here.
- [ ] AC2 (b): A timer handler that throws synchronously no longer stops the rest of its claimed batch in `apps/sync-server/src/storage/redis/timers.ts`; remaining timers do not wait for the 30 s lease. The #151 test that records the current behaviour is updated to the new behaviour.
- [ ] AC3 (c): IN scope (user decision). `parseTimer` rejects `at < 0` (e.g. `{"at":-5}`), matching `RELEASE_CLAIM`, so corrupted data no longer fires once after the lease. Test added.
- [ ] AC4: lint, typecheck, test and build pass.

## Out of scope
- Changing the 30 s lease length or the timer claim design.

## Open questions
- None. Note: Redis test runs need a quiet machine (see #110/#150).
