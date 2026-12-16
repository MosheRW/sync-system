# Spec: #210 chore(reader): release reader X.Y.Z

Issue: https://github.com/MosheRW/sync-system/issues/210

## Problem
The reader has had no release since 1.0.0 (tag `reader-v1.0.0`). Merged since: web fonts (#176), host-mounted books and fonts (#177, #180), content schema v3 (#183 spread layout and theme control, #186 emphasis, #184 notes, #190 sections), the finished button (#185), the authoring aid (#194, #195) and reader tests (#206). Schema v3 freezes at this release (ADR 0040 F1). The maintainer runs R1-R6 of `RELEASING.md` "Reader image release" by hand; agents never tag, push images or create releases. What is needed is the reviewed version-bump PR.

## Version number (open for the architect)
X.Y.Z is not decided here. The architect decides per `docs/versioning.md` "The reading app" (major/minor rules). Things to check for a possible breaking change:
- `READER_FONTS` (#176) is new with default `self`. A new variable with a default is minor by the rules, but the default changes what visitors see (bundled Noto fonts, `--weight-strong` 600 to 700) and the CSP is unchanged in default mode. Decide whether that is a "changed default that changes behaviour visibly".
- Schema v2 (#123) and v3 books are refused by a 1.0.0 reader, and a 1.0.0 member can't follow a leader on them (additive for 1.0.0 content; noted in CHANGELOG).
- Group position `v` 2 and 3 are sent only for books that need them; confirm no change for old books.
- `/health` JSON, port 8080, `node` user, URLs: confirm unchanged.
- Image label licence is now `GPL-3.0-only AND OFL-1.1`.

## User stories
- As the maintainer, I want a reviewed version-bump PR, so that I can run R1-R6 against a known commit.
- As a reader operator, I want an accurate CHANGELOG entry, so that I know what changes before I pull the image.

## Acceptance criteria
- [ ] `apps/reader/package.json` version, `READER_VERSION` in `apps/reader/src/config/version.ts` and the `## X.Y.Z` heading in `apps/reader/CHANGELOG.md` agree.
- [ ] The architect records the X.Y.Z choice and its reasoning against the major/minor rules, including the items above.
- [ ] `## Unreleased` in `apps/reader/CHANGELOG.md` becomes `## X.Y.Z` (with a fresh empty `## Unreleased` only if the file's convention needs it); the entry is complete and accurate against the merged PRs since 1.0.0 (#176, #177, #180, #183-#186, #190, #194, #195; others as found).
- [ ] The entry's stale phrases (for example "version 3 stays open for #186/#184 until the next reader release") are fixed to say schema v3 is final.
- [ ] R1's `BLOCKERS` list in `RELEASING.md` is reviewed: #27 and #28 are closed (verified), and the list is updated (or emptied) if the procedure needs it; the doc and any release-files test stay consistent.
- [ ] Any other place that names the reader version (README, sync `appVersion` default, tests) is checked and updated or confirmed unaffected.
- [ ] The reader dry run (`RELEASING.md` "Reader dry run (QA)") passes, including the mounted-resources smoke.
- [ ] `docs/roadmap.md` notes the pending release (and that the maintainer tags and pushes by hand).
- [ ] All repo checks pass; no tag, image push or GitHub release is made by an agent.

## Out of scope
- Running R1-R6, tagging `reader-vX.Y.Z`, pushing images, creating the GitHub release (maintainer).
- Packages' release group (`v*` tags, npm).
- New reader features or changes to schema v3.
- Interactive release scripts (#200).

## Open questions
- X.Y.Z: minor vs major (see above); the architect decides.
