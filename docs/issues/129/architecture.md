# Architecture: #129 chore(release): version the fixed group for the next release

Path: fast. Branch `chore/129-release-next` (PR #167), stacked on
`chore/164-review-findings` (#164, PR #165), which is stacked on `build/163-ws` (#163, PR #166). Merge bottom-up:
PR #166 → #165 → #167.

The plan works for either version. `V` below is the Gate 2 choice:
`1.1.0` (recommended) or `1.0.1`.

## Repo layout

- Layout: `monorepo` (pnpm workspaces; no submodules, no other repo).
- Touched: the Changesets fixed group (ADR 0016, `.changeset/config.json`):
  - `packages/protocol` (`@mosherw/sync-system-protocol`, npm)
  - `packages/client` (`@mosherw/sync-system-client`, npm)
  - `packages/react` (`@mosherw/sync-system-react`, npm)
  - `apps/sync-server` (`@mosherw/sync-system-server`, `private: true`, shipped
    only as the image; versioned by Changesets via `privatePackages.version: true`)
- Not touched: `apps/reader` (ignored by Changesets, own version, ADR 0023).
- Checks: root `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`,
  `pnpm release:dry-run` (default branch `main`).

## Findings (AC1)

Changes since `v1.0.0` (`git log v1.0.0..HEAD`), per package:

| Package  | Releasable changes since 1.0.0 | Pending changeset |
| -------- | ------------------------------ | ----------------- |
| protocol | none (`git diff v1.0.0 -- packages/protocol` is empty) | none; bumped by the fixed group |
| react    | none (diff empty)              | none; bumped by the fixed group |
| client   | forget cut-off fixes (#9: `8040f6c`, `a9b1ab8`) | `forget-cutoff-clock-skew.md` (patch) |
| server   | see below                      | 6 patch changesets |

Server changesets present: `create-budget-ttl-live-batches`, `pubsub-probe-race`,
`release-lost-timer-claims`, `shared-door-limits`, `shared-join-limits`,
`successor-liveness` (all patch). The stack below adds two more server patch
changesets: #163 (`ws` >= 8.23.0, GHSA-37g9-w4hg-h9qr; minimatch is dev-only and
needs none) and #164 (timer batch survives a throwing handler; `parseTimer`
rejects `at < 0`).

**Missing changeset:** #58 / PR #76 (`feat/58-secret-files`, merged as
`2bd8bfe`) has **no** changeset. It added `TOKEN_SECRET_FILE`,
`TOKEN_SECRET_PREVIOUS_FILE` and `REDIS_URL_FILE` (`59354a6`, `0fd5b41`,
`f1263f4`, ADR 0024) plus token-secret redaction hardening (`bcac846`,
`34c799f`, `fd1e979`, `9e4ac10`, `f19fcea`, `4d3ff13`). Chunk 1 adds it.

**`storage` is not a package.** `storage` is only a commit scope for
`apps/sync-server/src/storage/**`; there is no `packages/storage` and no
`storage` workspace. Its fixes ship in the server and are covered by server
changesets. Nothing to add.

Other commits since 1.0.0 are `fix(release)`, `fix(lint)`, `test`, `docs`
(repo tooling, not shipped in any package or the image) or `fix(reader)`
(ignored package): no changeset.

## Decisions

`Decisions: none open` (no ADR). One Gate 2 question: the version level.

### Gate 2 question: `1.0.1` (patch) or `1.1.0` (minor)

Changesets takes the highest bump over all pending changesets and, through
the fixed group, applies it to all four packages. So the level is set by
**one** changeset's type: the new `_FILE` changeset (chunk 1).

| | 1.0.1 (patch) | 1.1.0 (minor), **recommended** |
|---|---|---|
| Enforced by | `secret-files.md` as `'@mosherw/sync-system-server': patch` | `secret-files.md` as `'@mosherw/sync-system-server': minor` |
| Project policy (`docs/versioning.md`) | Conflicts: "a new env variable ... with a default" is listed as **minor**; three new optional `_FILE` variables would ship as a patch | Matches the policy |
| Image tags (step 6 pushes `X.Y.Z`, `X.Y`, `X`, `latest`) | `:1.0`, `:1`, `:latest` move to 1.0.1: operators pinned to `:1.0` get the `ws` DoS fix automatically | New `:1.1`; `:1`, `:latest` move. `:1.0` stays on 1.0.0 **without** the `ws` fix: those operators must move to `:1.1` or `:1` (release notes must say so) |
| npm consumers | `^1.0.0` and `~1.0.0` both pick it up | `^1.0.0` picks it up; `~1.0.0` does not (the client only has patch-level fixes, so they miss the forget cut-off fix until they widen the range) |
| Fixed group | protocol and react get a patch with no changes of their own | protocol, react and client get a minor with no new API (accepted cost of ADR 0016's one version) |
| Changelog honesty | `_FILE` listed under "Patch Changes" | `_FILE` under "Minor Changes" in the server changelog; the others under "Patch Changes" |
| Issue text / roadmap | Matches the issue title ("as 1.0.1") | Roadmap line for #129 is updated (docs chunk) |

**Recommendation: 1.1.0.** The project's own versioning policy classifies new
optional env variables as minor, and the server gained a user-visible feature
(secret files, ADR 0024) plus the shared join and door budgets. Mislabeling a
feature as a patch makes the semver promise unreliable from the first
follow-up release. The real cost is the `:1.0` image tag not receiving the
`ws` fix; that is mitigated by an explicit line in the release notes and the
operator guide's Upgrading note ("move from `:1.0` to `:1.1` or `:1`"). A
1.0.1 backport for `:1.0` pinners is possible later but out of scope.

The other server changesets stay `patch` in both options (the shared
budgets are fixes that bring multi-instance behaviour to the documented
per-app limits; no variable, default or limit changes).

## Approach

1. Add the missing server changeset for #58, typed per Gate 2.
2. Bring the stack in: merge `origin/chore/164-review-findings` into this
   branch (a merge commit, never a rebase: the branch is pushed), so the #163
   and #164 changesets are present. All 9 + 1 changesets must be in
   `.changeset/` before step 3.
3. `pnpm changeset version` (RELEASING.md Phase A step 2). It bumps all four
   `package.json` versions to `V`, writes the four `CHANGELOG.md` sections and
   deletes the consumed changesets. Run `pnpm format` afterwards if
   `prettier --check` complains about the generated changelogs (generated
   text only; never reword entries by hand except formatting).
4. Docs (operator guide Upgrading note, image pin examples, roadmap line).
5. Verify: lint, typecheck, test, build, `pnpm release:dry-run`.

Rejected: bumping versions and writing changelogs by hand (ADR 0016 says
Changesets writes them; hand edits drift from the fixed group). Rejected:
one changeset per `_FILE` commit (one feature, one entry).

## What `pnpm release:dry-run` checks, and what state it needs

`scripts/release/dry-run.ts` (AC3):

1. `packAndCheck` (`pack:check`): pnpm equals the pinned `packageManager`
   version (10.28.0), the publishable set, at most one `workspace:` range per
   dependency map, no pnpmfile, then packs protocol, client and react (needs
   `dist/`, so `pnpm build` first), checks the file allow-list, each packed
   `package.json`, and **one shared version** across the three tarballs.
2. For each tarball, the #92 guard asks `https://registry.npmjs.org` whether
   that exact `<name>@<version>` exists:
   - 404 (not published): `npm publish <tgz> --dry-run --ignore-scripts --access public`.
   - 200: compares the local sha512 with the published `dist.integrity`;
     a difference fails the run (this is why it fails today: the local
     client differs from the published 1.0.0).
   - Any other result (network error, other status,
     `NODE_TLS_REJECT_UNAUTHORIZED=0`) fails the run.

It does **not** compare against a git tag, `main`, or the previous version,
and it does not run `pnpm audit`. So after the bump to `V`, all three
versions are unpublished (404) and the run passes **on this branch, before the
stack is merged and before anything is published.** Required state: the
bump committed, `pnpm build` done, pnpm 10.28.0 on `PATH`, network access to
registry.npmjs.org. Nothing the user must do first.

It will start failing again for `V` only after the user publishes `V` from a
different build (other host OS or image digest give other gzip bytes, see
RELEASING.md Known limits); QA dry runs therefore run on this PR before
publishing. The release-mode audit (`pnpm audit --audit-level=high`) runs in
RELEASING.md step 2, not in `release:dry-run`; it needs #163 (ws) in the
same tree, which the stack guarantees.

## Files to create / modify

- `.changeset/secret-files.md` (create): server changeset for #58, type per
  Gate 2. Planned text:
  ```md
  ---
  '@mosherw/sync-system-server': minor
  ---

  **Secrets from files (#58):** `TOKEN_SECRET_FILE`, `TOKEN_SECRET_PREVIOUS_FILE`
  and `REDIS_URL_FILE` read the value from a file once at startup (Docker or
  Kubernetes secrets), as an alternative to `TOKEN_SECRET`,
  `TOKEN_SECRET_PREVIOUS` and `REDIS_URL`. Setting both `X` and `X_FILE` is a
  `Config error`; one trailing newline is removed; files over 4 KiB are
  refused. The content is never printed, and the path only for an entry that
  exists. Token secrets are also kept out of logs and string conversions in
  more places. Unset, nothing changes.
  ```
  (`minor` for 1.1.0, `patch` for 1.0.1. Wording must match `docs/operator-guide.md` and ADR 0024; the engineer
  checks it against them.)
- `packages/protocol/package.json`, `packages/client/package.json`,
  `packages/react/package.json`, `apps/sync-server/package.json`: version
  `1.0.0` to `V` (generated by `changeset version`).
- `packages/protocol/CHANGELOG.md`, `packages/client/CHANGELOG.md`,
  `packages/react/CHANGELOG.md`, `apps/sync-server/CHANGELOG.md`: new `## V`
  section (generated).
- `.changeset/*.md` except `README.md` and `config.json`: deleted (consumed).
- `docs/operator-guide.md`: Upgrading bullet for `V`; the two image pin
  examples (`ghcr.io/mosherw/sync-system-server:1.0.0`, lines ~43 and ~956)
  to `:V`. The "Known limits of 1.0.0" heading stays (still accurate; renaming
  changes an anchor).
- `docs/roadmap.md`: the #129 line (and the #9 line "releases it as 1.0.1")
  state the chosen `V` and "versioned, release by hand pending".
- `docs/issues/129/STATE.md`: phase, model log.

No source, test, lockfile or dependency change on this branch.

## Contracts

None changed by this branch (no API, message or schema change). The version
in `/health` comes from `apps/sync-server/package.json` and becomes `V`.

## Docker impact

None in files. The image built from the release commit reports `V` on
`/health` and is pushed with tags `V`, `X.Y`, `1`, `latest` by the user
(step 6).

## Docs impact

- `docs/operator-guide.md` (Upgrading note, pin examples).
- `docs/roadmap.md` (#129 and #9 lines).
- The four `CHANGELOG.md` files (generated).
- `RELEASING.md`: none. Its `V=1.0.0` lines are placeholders (pinned by
  `release-files.test.ts`); do not edit them.

## Risks / edge cases

- **Stack ordering:** if #163 or #164 adds or changes a changeset after the
  version commit (fix round), do **not** run `changeset version` again: it
  would bump to the next version. Instead, merge the lower branch, move the
  new entry by hand into the existing `## V` section of the affected
  changelog(s) in the same style, delete the changeset file, and commit
  `chore(release): fold #<n> changeset into V`. Same if another PR with a
  changeset reaches `main` before this stack merges.
- **Commit hashes in changelogs:** the generator prefixes each entry with the
  short SHA of the commit that added the changeset. The repo merges with
  merge commits, so the SHAs stay reachable. A squash merge of the stack
  would dangle them (cosmetic only).
- **Prettier:** generated changelog lines may need `pnpm format`; `pnpm lint`
  runs `prettier --check .`.
- **Network:** `release:dry-run` fails closed without registry access; a
  failure there is re-run, never treated as a pass.
- **`:1.0` image pinners (1.1.0 only):** they do not get the `ws` fix; called
  out in the release notes and the operator guide.

## Security-sensitive areas

Security-sensitive: no

Versions, changelogs and docs only. No code, dependency, secret or
credential is touched; the `ws` upgrade is #163's change and reviewed there.
Agents never publish, tag, push images or create tokens.

## Implementer model

Implementer model: sonnet
Mechanical, tool-driven change following the 1.0.0 version commit `3770190`
(`chore(release): version packages for 1.0.0`); hand-written files are one
changeset plus two docs files; no open decision once Gate 2 picks `V`.

## Test plan

| AC | Check |
|---|---|
| AC1 | Before `changeset version`: `.changeset/` holds the 7 existing + #163 + #164 + `secret-files.md` changesets; `git diff v1.0.0 -- packages/protocol packages/react` is empty (recorded above); `storage` finding recorded above |
| AC2 | After: all four `package.json` at `V`; `## V` in all four changelogs; server changelog lists `_FILE` under Minor (1.1.0) or Patch (1.0.1) and the `ws` and #164 entries; `.changeset/` holds only `README.md` and `config.json` |
| AC3 | `pnpm build && pnpm release:dry-run` ends with `release:dry-run: ok (nothing was published)` and three `npm publish ... --dry-run` lines for `V` (404 path). QA additionally runs RELEASING.md "Dry run (QA)" (step 2 block with `MODE=dry-run`, includes `pnpm audit`) if Docker is available, and the step 6 check block (`/health` reports `V`) |
| AC4 | `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` green |
| AC5 | No `npm publish` (without `--dry-run`), `git tag`, `docker push`, `gh release`; PR body lists the manual steps below |

## Implementation chunks

1. `chore(release): add the missing changeset for secret files (#58)`
   (`.changeset/secret-files.md`, `minor` for 1.1.0 or `patch` for 1.0.1)
2. `chore(merge): merge chore/164-review-findings into chore/129-release-next`
   (only if the lower branches moved since this branch was cut; brings the
   #163 and #164 changesets)
3. `chore(release): version packages for V` (`pnpm changeset version`, plus
   `pnpm format` on the generated files if needed; message per RELEASING.md
   Phase A step 2, e.g. `chore(release): version packages for 1.1.0`)
4. `docs(release): note the V upgrade in the operator guide and roadmap`
5. `docs(state): record verification for #129`

## Manual release steps (user)

Agents stop at the merged release PR. The user runs these by hand, in Git
Bash, per `RELEASING.md` (the blocks there are the source of truth; this is
the order with this version). Gate 2 decision: `V` = `1.1.0` (the user chose the minor).

**Phase A (finish):**
1. Review the versions and changelogs on this PR; run or read QA's
   [Dry run (QA)](../../../RELEASING.md#dry-run-qa) result.
2. Merge the stack bottom-up by PR number: #166 (issue #163, `build/163-ws`),
   then #165 (issue #164, `chore/164-review-findings`), then #167 (issue #129,
   this PR). After the last merge, `main` holds all four packages at `V`.

**Phase B (after the merge, maintainer only):**
0. Before you start: check the
   [moby/buildkit advisories](https://github.com/moby/buildkit/security/advisories)
   for the pinned `v0.35.1`. Step 0 (ownership checklist) is first release
   only: skip.
1. Setup lines with `export V=1.1.0` and `export PR=<n>`, where
   `<n>` is the merged PR whose **merge commit on `main`** contains the
   version commit. List candidates with the "Which PR" `gh pr list` command;
   with a GitHub stack merge it can be the bottom PR, #166 (issue #163). Step 1 refuses
   a wrong pick.
2. Step 1: tag `vV` on the host and push the tag; run the printed `export M=...`.
3. Step 2: build container (`MODE` unset = `release`). It runs install,
   `pnpm audit --audit-level=high`, lint, typecheck, test, build, smoke,
   `pack:check`. Keep the three `sha512-...` lines.
4. Step 3: create the npm granular token (1 day, read and write, **only the
   three packages** since this is not the first release, your IPv4 `/32`,
   bypass 2FA on).
5. Step 4: publish container; confirm the three lines, paste the token at
   the prompt only. Then `docker ps -a --filter name=sync-release-publish`
   lists nothing.
6. Step 5: revoke the npm token now; then run the verify block until three
   `ok` lines.
7. Step 6: create the pinned `sync-release` builder, run the check block
   (`/health` must report `V`), create the GHCR classic `write:packages`
   token and the Docker Hub Read & Write token, run the push block (tags
   `V`, `X.Y`, `1`, `latest` on both registries), record the manifest-list
   digest, check the credential helpers, **revoke both tokens**,
   `docker buildx use default`.
8. Step 7: `notes.md` from the `## V` section of
   `apps/sync-server/CHANGELOG.md`, the three integrity lines and the image
   digest; **for 1.1.0 add:** "The `ws` DoS fix (GHSA-37g9-w4hg-h9qr) is in
   1.1.0; the `:1.0` image tag stays on 1.0.0: move to `:1.1` or `:1`."
   Then `gh release create "vV" --title "vV" --notes-file notes.md`.
9. Step 8: remove `$REL`; confirm no release tokens remain on npm, GHCR,
   Docker Hub.
10. Afterwards (orchestrator / pm): record the release in `docs/roadmap.md`
    (tag, npm versions, image digest) and close the follow-up items.
