# Spec: #126 test(server): close the last gaps in the operator-guide secret check

Issue: https://github.com/MosheRW/sync-system/issues/126
Path: fast. Change type: test. Follow-up to #59 (PR #109), security code review
round 2, low advisories N1-N3:
https://github.com/MosheRW/sync-system/pull/109#pullrequestreview-6103875118

## Problem
The "operator guide passes secrets safely (#51)" check in
`apps/sync-server/test/repo-hygiene.test.ts` still misses a few contrived
forms. The operator guide uses none of them today, but the check should catch
them (or document why it doesn't). Applies to `TOKEN_SECRET`,
`TOKEN_SECRET_PREVIOUS` and `REDIS_URL`.

- **N1:** a `\` glued to a safe value counts as the end of the value, so
  `TOKEN_SECRET=${X}\` followed by `abc` on the next line passes, though the
  shell joins it into `${X}abc`.
- **N2:** a single `&` with no blank (`x&TOKEN_SECRET=abc`) and backticks
  (`` `TOKEN_SECRET=abc` ``) are not recognised as assignment lead-ins.
- **N3:** Docker drops comment and blank lines inside a continued `ENV`/`ARG`,
  so a secret name after such a line is missed; and
  `"$(openssl rand ...; echo abc)"` counts as safe because `;` is allowed
  inside the openssl token.

## Acceptance criteria
- [ ] AC1: Each form above (N1 line-continuation after a safe value; N2 `&`
  without blank and backtick lead-ins; N3 comment/blank lines inside a
  continued `ENV`/`ARG`, and `;` inside the `$(openssl rand ...)` token) fails
  the test for all three names, or is recorded in the test as an accepted gap
  with a reason.
- [ ] AC2: Each fixed form has a bad sample in the test's self-check that the
  check rejects.
- [ ] AC3: The existing `*_FILE` ok samples and the current operator guide
  still pass.
- [ ] AC4: No regex with nested or overlapping quantifiers (no ReDoS).

## Out of scope
- Changes to the operator guide or any product code; the diff is limited to
  `apps/sync-server/test/repo-hygiene.test.ts` (plus `docs/issues/126/`).
- New secret names beyond `TOKEN_SECRET`, `TOKEN_SECRET_PREVIOUS`, `REDIS_URL`.
- A full shell or Dockerfile parser.
