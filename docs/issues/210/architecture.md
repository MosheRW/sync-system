# Architecture: #210 chore(reader): release reader 1.1.0

Path: fast. Branch `chore/210-reader-release`. Base `main` (`b161528`).
Last reader release: `reader-v1.0.0` -> `8722bea` (2026-11-29 merge of PR #114).

## Repo layout

`single` repo with pnpm workspaces (`apps/*`, `packages/*`); no submodules,
no other repo. Affected: `apps/reader` (version, CHANGELOG, README),
`apps/sync-server/test/release-files.test.ts` (pins the reader version and
the R1 blockers), root `RELEASING.md`, `docs/versioning.md`,
`docs/roadmap.md`. Checks: `pnpm --filter @mosherw/sync-system-reader test`,
`pnpm --filter @mosherw/sync-system-reader typecheck`,
`pnpm --filter @mosherw/sync-system-reader build`, the release-files test in
`apps/sync-server`, root `pnpm lint` (prettier, link check).

Decisions: none open (no ADR; the version call is made below against the
accepted rules of `docs/versioning.md` "The reading app" and ADR 0023, and
put to the user at Gate 2).

## 1. Version: 1.1.0 (recommended)

The rules (`docs/versioning.md`, "Breaking for the reader"), checked against
`git diff reader-v1.0.0 origin/main -- apps/reader` and the merged PRs
#130, #169, #168 (#123-#125), #178, #179, #181 (#176, #177, #180), #188
(#185), #189, #191, #192, #193 (#183, #186, #184, #190), #196, #197 (#194,
#195), #207 (#206):

| Major rule | Finding | Verdict |
|---|---|---|
| Removing or renaming a `READER_*` variable | `known-vars.ts` only adds `READER_FONTS`, `READER_FONT_UI`, `READER_FONT_READING`, `READER_RESOURCES_DIR`, `READER_RESOURCES_MODE` | none |
| Refusing a value that started before | 1.0.0 refuses every unknown `READER_*` name (`collectUnknownReaderVariables` -> `Config error`), so no 1.0.0 config can contain the five new names. The `schema.ts` diff only adds parsers; no existing range, set or cap changed (only the `READER_BOOK`/`READER_LIBRARY` message text when a folder is mounted). | none |
| Changed default that changes behaviour visibly (entry page, library, UI language, `?src`, timeouts, size caps) | `READER_FONTS` is a **new** variable, default `self`: bundled Noto Sans/Serif Hebrew instead of the system stack, and `--weight-strong` 600 -> 700 for everyone. No existing default changed; same pages, same content, same URLs, the CSP is byte-identical in `self` mode, no third-party request, nothing the operator must do. `READER_FONTS=system` gives the system fonts back (bold stays 700). | **minor** (see 1.1, the debatable one) |
| Image contract: port 8080, `node` user, `/health` and its JSON (`status`, `version`) | Dockerfile diff: `ENV READER_RESOURCES_DIR=/resources` (without a mount: as before; a missing folder in `add` mode is "none") and the licence label. `USER node`, `PORT` unchanged. `/health` is the same body without a mount; with a mount it gains a `resources` object (an addition, only with the new feature). R3's exact `grep -qx` still matches (R3 mounts nothing). | none |
| Licence label `GPL-3.0-only` -> `GPL-3.0-only AND OFL-1.1` | Metadata on the image, not part of the image contract list; it adds the font licence that the bundled fonts require. Licence-policy scanners may flag OFL: say so in the CHANGELOG. | none (note) |
| Removing or changing a URL (`/?book=`, `/?src=`, `/library`, `/`) or a bundled content ID | No reader content file deleted or renamed (`git diff --name-status`: only additions under content/samples). New paths only: `/fonts/<slug>/OFL.txt`, `/theme-init.js`, font assets. The new check "a library book must carry its listed ID" (#177 L7) cannot refuse a bundled book (the index is built from the files). | none (new pages are minor) |
| Content | `SUPPORTED_SCHEMA` 1..1 -> 1..3: a looser limit. v1 files and fingerprints unchanged. v2/v3 books are refused by a 1.0.0 reader; that is old readers vs new content, not a change to what 1.x accepted. | minor |
| Group position | Books without `repeat`/notes still send byte-identical `{"v":1,"pageIndex"}` (`position.ts`); v2/v3 only for books a 1.0.0 reader cannot open. | none |
| Dropping a sync server major | Still sync 1.x. The finished button (#185) needs server messages that are **not released yet** (pending changeset `.changeset/finished-button.md`; server is 1.1.0). Against a 1.0/1.1 server the button is hidden (`#185 architecture.md` section 9, "Old server"); old servers strip the optional `keepFinished` (non-strict zod objects in `v1.1.0` schemas). | none (note) |

Fixes, docs and tests (#181, #207) are patch-level and ride along.
Highest level found: minor. **Recommendation: 1.1.0**, image tags `1.1.0`,
`1.1`, `1`, `latest`.

### 1.1 The debatable call, for Gate 2

**Option A, 1.1.0 (recommended).** The font change is a new variable with a
default, which the rules list as minor; the parenthetical of the "changed
default" rule names functional defaults (what is shown, what loads, what is
accepted), and typography is none of those. Nothing an operator configured
stops working. Operators on `:1` / `:latest` get the new look with no
action; the CHANGELOG's upgrade note says so and names `READER_FONTS=system`.
Plan chunk 5 writes this precedent into `docs/versioning.md` so the next
release does not re-argue it.

**Option B, 2.0.0.** Treats "visitors see different fonts and heavier bold"
as a visible default change. Pro: operators pinned to `:1` keep the exact
1.0.0 look until they choose to move. Cons: no breakage exists to warn about
(no config, URL, content or contract change), operators on `:1` would get
none of the 1.x fixes or features without a manual tag change, and a major
on a look change sets a precedent that every design-token change is a major.
`READER_FONTS=system` cannot fully restore the 1.0.0 look either way
(weight 700). If B is chosen: replace `1.1.0` with `2.0.0` everywhere below
and drop chunk 5 (or reword it to state the opposite precedent).

## 2. Approach

Hand bump per ADR 0023 B1: three places together, a CHANGELOG accuracy pass,
the R1 blocker list, docs that name the version, the roadmap note. No
product code. Agents never tag, push images or create releases.

Rejected: a fresh empty `## Unreleased` heading. At `reader-v1.0.0` the file
had none (`## 1.0.0` only); the first feature PR after a release adds it. So
`## Unreleased` is renamed and no new one is added.

## 3. Files to change

- `apps/reader/package.json`: `"version": "1.1.0"`.
- `apps/reader/src/config/version.ts`: `READER_VERSION = '1.1.0'` (the
  sync client's default `appVersion` and `/health` follow; the existing
  test keeps it equal to `package.json`).
- `apps/reader/CHANGELOG.md`: `## Unreleased` -> `## 1.1.0`; accuracy pass
  (section 4).
- `apps/sync-server/test/release-files.test.ts`: the "keeps the reader
  private at its own 1.0.0" test pins `1.1.0` (name, `version`,
  `READER_VERSION` regex) and also expects `## 1.1.0` and `## 1.0.0`; the
  two R1 blocker assertions follow section 5.
- `RELEASING.md` "Reader image release": the **Blocked** paragraph, the R1
  `BLOCKERS` line, and the `export RV=1.0.0` examples (setup block and
  "Reader dry run (QA)") -> `1.1.0`. Nothing else in the R1-R6 blocks.
- `apps/reader/README.md`: the stale "Release status" paragraph (still says
  1.0.0 is published only after #27/#28 close) becomes a short pointer to
  `CHANGELOG.md` and the tag scheme; the `docker run` example and the Docker
  Hub line use `1.1.0`.
- `docs/versioning.md` "The reading app": one sentence (Option A only):
  a new look (fonts, weights, spacing, colours) that keeps every setting,
  URL, content file and the image contract working is minor.
- `docs/roadmap.md`: the "Still open" bullet about the reader image says
  1.1.0 is versioned on `main` by #210 and waits for the maintainer's R1-R6;
  follow-up: pin `compose.production.yaml`/`docs/production.md` to the new
  digest after R4.

Confirmed unaffected: `README.md` (root; no reader version),
`.changeset/config.json` (reader stays in `ignore`, `private: true`),
`apps/reader/test/boot.test.ts` and `config-cases.ts` (`'1.0.0'` there is an
arbitrary `READER_SYNC_APP_VERSION` value, not `READER_VERSION`),
`server-handler.node.test.ts` and `sync-config.node.test.ts` (use the
constant), `docs/operator-guide.md` (server versions only).
**Deliberately not changed here:** `compose.production.yaml` line 187 and
`docs/production.md` lines 40 and 130 pin
`sync-system-reader:1.0.0@sha256:9cf851...`. The new digest exists only
after R4, so the pin moves in a follow-up PR after the release (handoff
step R6+). No test pins it (checked).

## 4. CHANGELOG accuracy pass (`apps/reader/CHANGELOG.md`)

The engineer checks every bullet against its merged PR and fixes, at least:

1. **Upgrade notes first.** A short "Upgrading from 1.0.0" list at the top of
   `## 1.1.0`: the default look changes (bundled Noto fonts, bold 700;
   `READER_FONTS=system` for system fonts); the image label licence is now
   `GPL-3.0-only AND OFL-1.1`; the image sets `READER_RESOURCES_DIR=/resources`
   (nothing changes without a mount); 1.0.0 readers refuse schema v2 and v3
   books and 1.0.0 members can't follow a leader on them, so update every
   reader of a group together; books with `repeat`, sections or notes need
   the sync app's `maxMessageBytes` at the value the README states
   (verify: the v2 note says 1400; check what v3 notes need); the finished
   button needs a sync server with #185 (not in server 1.1.0; hidden on
   1.0/1.1 servers).
2. **Schema v3 is final.** Replace "The supported schema range is now 1 to
   3; version 3 stays open for #186/#184 until the next reader release." with
   wording that the app reads versions 1 to 3 and version 3 (fields and
   limits, and group position v3) is frozen with this release (ADR 0040 F1,
   ADR 0038 G1, ADR 0036 D1); later fields need version 4.
3. The #123 bullet: "The app reads versions 1 to 2" is stale (now 1 to 3,
   point to the bullet above); "A 1.0.0 reader refuses a version 2 file"
   -> versions 2 and 3.
4. The #125 authoring-aid bullet: it now writes version 2, or version 3
   with a `schema: 3` header line (#186, #194, #195).
5. Notes (#184): add the reconnect behaviour pinned by #206/#207 (a note
   the leader changed while a member was away glows and is announced; a
   late join stays silent), if `docs/issues/184` and #207 confirm it.
6. Finished button (#185): add the server requirement from item 1.
7. Order and grouping: one blank-line-free list grouped as content schema
   (v2, v3: layout, emphasis, notes, sections), group features (repeat
   counter, position versions, finished), app (theme, fonts, sections
   sheet), operators (fonts setting, mounted folder, library index, label),
   authoring aid, samples. Keep each bullet's facts; check numbers named
   (font bytes "about 71 KB for eight files" against `dist/fonts`, caps
   500 books / 32 MiB, 20 fonts / 16 MiB, 256 counted items, 20 notes,
   1375 bytes) against the code.
8. No PR missing: #181 (font advisories) gets a line only if it changed
   operator-visible behaviour (the Google-mode CSP narrowing does: mention
   it inside the `READER_FONTS` bullet); #207 is tests only (no line);
   #175, #140, #154 are compose/release procedure, not the image (no line).

## 5. R1 `BLOCKERS`

Verified: #27 `CLOSED COMPLETED` by PR #73; #28 `CLOSED COMPLETED` by PR #114
(merge commit `8722bea`, the 1.0.0 tag itself), so both are ancestors of any
later `RM` and the R1 loop would still pass. Open issues today: #200, #208,
#210, none blocking a reader release.

Recommendation: **empty the list for 1.1.0** (`BLOCKERS=""`; `for n in $BLOCKERS`
with an empty, set variable is a no-op under `set -u`) and reword the
**Blocked** paragraph to the general rule: list the issues that must be
closed before this release in `BLOCKERS`, or leave it empty; 1.0.0 waited
for #27 and #28 (both closed). Every check of the loop stays (state,
`stateReason`, `closedByPullRequestsReferences`, ancestor check, typed
confirmation). In `release-files.test.ts`, the literal
`'BLOCKERS="27 28"'` becomes a regex `/^\s*BLOCKERS="[0-9 ]*"$/m` and the
"until #27 and #28 are closed" prose assertion pins the new sentence; the L1
mechanism assertions are unchanged.
Alternative: leave `"27 28"` and only reword the prose. Harmless (two extra
`gh` calls) but keeps a stale list in a procedure the maintainer reads
line by line.

Risk: open PR #201 (interactive release scripts, #200) also edits
`RELEASING.md`; whichever merges second resolves a small conflict in the
reader section.

## 6. Contracts, data, Docker

- Data model changes: none. Contracts (API, messages): none; the version
  string on `/health` and the sync `appVersion` default change value only.
- Docker impact: none in this PR (no Dockerfile or compose change; the
  production compose pin moves after R4, see section 3).
- Docs impact: `apps/reader/CHANGELOG.md`, `apps/reader/README.md`,
  `RELEASING.md`, `docs/versioning.md`, `docs/roadmap.md`.

## 7. Risks / edge cases

- Releasing the reader before the server release that carries #185: the
  finished button stays hidden for every deployment until a server minor
  ships it. Not a blocker; the CHANGELOG says so. The user may prefer to
  release the packages/server (pending changeset) first or right after.
- `main` says 1.1.0 between the merge and the maintainer's tag (accepted in
  ADR 0023 B1 consequences); README examples name `1.1.0` before the image
  exists.
- Local Docker Hub pulls may 401 on this machine (#176, #177 STATE). See the
  test plan for the fallback order; a deviation must be recorded, never
  hidden.

## 8. Security

Security-sensitive: no

Version strings, a CHANGELOG, docs and two test literals. No auth, endpoint,
message handler, input parsing, schema, secret, crypto, PII or dependency
change. The one procedure edit (`BLOCKERS` list and its prose) keeps every
check of the R1 block (security L1 of #77) and is pinned by the existing
test. The orchestrator may still route it through plan review; nothing here
needs it.

## 9. Implementer model

Implementer model: opus
Seven files (more than the ~3 for `sonnet`) and a CHANGELOG accuracy pass
that needs judgment against nine merged PRs and four ADRs.

## 10. Test plan

| AC | Check |
|---|---|
| Three places agree | `sync-config.node.test.ts` (READER_VERSION = package.json); release-files test (1.1.0 in package.json, version.ts, `## 1.1.0` and `## 1.0.0` in CHANGELOG); `grep -n '^## ' apps/reader/CHANGELOG.md` shows `## 1.1.0` then `## 1.0.0`, no `## Unreleased` |
| Version recorded | this file, section 1 |
| Changelog complete and accurate | QA reads section 4 against the PRs; `grep -n "stays open\|1 to 2" apps/reader/CHANGELOG.md` finds nothing stale |
| BLOCKERS reviewed | release-files test; `gh issue view 27/28 --json state,stateReason` |
| Other version places | `grep -rn "1\.0\.0" apps/reader README.md RELEASING.md docs/versioning.md` leaves only history, the arbitrary test values and the compose/production pin (section 3) |
| Checks | `pnpm --filter @mosherw/sync-system-reader test`, `... typecheck`, `... build`; `pnpm --filter @mosherw/sync-system-server exec vitest run test/release-files.test.ts`; root `pnpm lint` |
| Dry run | `RELEASING.md` "Reader dry run (QA)" with `RV=1.1.0` on the pushed branch head: R3 block (amd64 build, `/health` = `{"status":"ok","version":"1.1.0"}`, non-root, no maps, labels incl. `GPL-3.0-only AND OFL-1.1`, arm64 build). Never R1, R4, R5; no tag, token, login or push. Then `bash apps/reader/tools/smoke/mounted-resources.sh` ends with `PASS`, peak under 200 MiB. |

Docker on this machine: Docker Desktop is running; docker.io pulls
(`docker/dockerfile:1`, `node:24-alpine@sha256:8a32c8...`) have returned
401. In order: (1) run as written; (2) retry with an anonymous client
config, `DOCKER_CONFIG="$(mktemp -d)"` for the run (stale Desktop
credentials are the usual cause; never log in); (3) only if both fail, use
`mirror.gcr.io` at the same pinned digest (Docker Desktop
`registry-mirrors`, or the smoke's `IMAGE=` with an image built from a
temporary Dockerfile copy as in #177) and record in `STATE.md` exactly
which R3 checks ran on what. A temporary Dockerfile copy makes the R3 clone
unclean, so R3 itself needs (1), (2) or the daemon mirror.

## 11. Implementation chunks

1. `chore(reader): bump the reader to 1.1.0`: `package.json`, `version.ts`,
   `## Unreleased` -> `## 1.1.0`, and the release-files version test.
2. `docs(reader): correct the 1.1.0 changelog entry`: section 4.
3. `docs(release): clear the reader blockers for 1.1.0`: `RELEASING.md`
   Blocked paragraph, `BLOCKERS=""`, `RV=1.1.0` examples, release-files
   blocker assertions.
4. `docs(reader): point the readme at the 1.1.0 image`.
5. `docs(versioning): count a new reader look as a minor change` (Option A
   only).
6. `docs(roadmap): note the pending reader 1.1.0 release`.

## 12. Maintainer handoff (after the PR is merged; by hand, never an agent)

From `RELEASING.md` "Reader image release", `RV=1.1.0`:

- Optional first: the reader dry run on `main` at the merge commit.
- **R1** tag `reader-v1.1.0` on the merge commit (`RM` = `origin/main`);
  the block checks the three places and (now empty) blockers.
- **R2** step 2 in `MODE=check` with `REF=reader-v1.1.0 M=$RM`.
- **R3** image check (amd64 + arm64 build), writes `$IMG/checked`.
- **R4** push both registries, tags `1.1.0`, `1.1`, `1`, `latest`; record the
  digest; revoke both tokens.
- **R5** `gh release create reader-v1.1.0 --verify-tag --latest=false`
  with the `## 1.1.0` section and the digest.
- **R6** anonymous pulls, digests equal R4, no login left, clean up
  `$IMG`/`$REL`, switch the builder back.
- Afterwards (agents can do it once the digest is known): a PR pinning
  `READER_IMAGE` in `compose.production.yaml` and `docs/production.md` to
  `1.1.0@sha256:<R4 digest>`, and the roadmap release record.
