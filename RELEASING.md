# Releasing

How the maintainer releases the three npm packages and the server image, by
hand, without GitHub Actions. The decisions behind it are
[ADR 0016](docs/decisions/0016-versioning-and-npm-release.md) (versions, npm)
and [ADR 0017](docs/decisions/0017-server-image-publishing.md) (image); the
version rules are [`docs/versioning.md`](docs/versioning.md). The steps run
through one interactive script, `scripts/release/release.sh`
([ADR 0041](docs/decisions/0041-release-script-dry-run-without-a-terminal.md)); this file
says what each step does and why, and what to do by hand around it.

The reading app's image has its own standalone release: see
[Reader image release](#reader-image-release).

**Only the maintainer runs Phase B.** Agents and automation prepare the
release PR and run the [dry run](#dry-run-qa); they never tag, publish, push
an image or create a GitHub release.

## The rule

Code that runs project dependencies never sees a credential, and the place
that holds a credential runs no project code. Three places:

| Place                 | Runs                                                                           | Credentials                                  |
| --------------------- | ------------------------------------------------------------------------------ | -------------------------------------------- |
| The host              | `git tag`, `git bundle`, `docker`, the image build and push                    | your git login; the registry tokens (step 6) |
| The build container   | install, audit, lint, typecheck, test, build, smoke, `pack:check`              | none, ever                                   |
| The publish container | `npm publish` of three checked tarballs; no clone, no install, no project code | the npm token only (step 4)                  |

`release.sh` runs on the host. It runs no project code there: every `node`,
`pnpm` and `npx` runs inside a container.

## Before you start

- Docker with `buildx` (Docker Desktop is fine), `git`, `gh` (logged in),
  `bash` 4.4 or newer.
- **The script is bash, never PowerShell or cmd.** There `$V` and `read -rs`
  mean something else or nothing (PowerShell stops with
  `ParserError: Missing closing ')'` on bash syntax). On Windows run it in
  Git Bash. From a PowerShell terminal, start bash in it first:
  `& "C:\Program Files\Git\bin\bash.exe" -l` (the prompt changes to `$`),
  then run `bash scripts/release/release.sh ...` there. Alternative: put the
  command in a `.sh` file **outside the repo** and run
  `& "C:\Program Files\Git\bin\bash.exe" <file>`; the script still needs your
  terminal for its prompts. Never write a token into such a file: the script
  reads tokens only at its prompts. Delete the file after the release.
- The script exports `MSYS_NO_PATHCONV=1`, so container paths such as
  `/release/...` are not rewritten in Git Bash, and converts host paths with
  `cygpath -m`.
- **Paste a token only right after its token prompt is visible** (the prompt
  ends with `paste the token now:`). Right before each token prompt the
  script discards anything typed ahead. If the script has already stopped
  (a failed check, Ctrl-C), a paste lands at the shell prompt, and PowerShell
  writes it to its history file at once. If a token is ever pasted at a
  shell prompt (PowerShell or bash), revoke it now, create a new one, and
  remove the line from the history file (PowerShell: the file
  `(Get-PSReadLineOption).HistorySavePath` names; bash: `history -d <number>`,
  and `~/.bash_history`).
- Never run the script with shell tracing (`bash -x`, or `xtrace` in
  `SHELLOPTS`): it would print the token, so the script refuses to start.
- The container images are pinned by tag and digest in one file,
  `scripts/release/sh/pins.sh` (`NODE_IMAGE`, `REDIS_IMAGE`,
  `GITLEAKS_IMAGE`, `BUILDKIT_IMAGE`;
  [ADR 0042](docs/decisions/0042-node-image-bump-entry-in-release-script.md)). Every step
  reads them from there. Bump the Node image only on purpose, like this
  ([ADR 0020](docs/decisions/0020-deterministic-packed-manifests.md)):
  - Make the bump its own PR, reviewed by a second person (or a second
    session) who re-runs the checks below.
  - Run `docker buildx imagetools inspect docker.io/library/node:24` (or the
    exact `24.x.y` tag). It must show the new index digest from the
    official `library/node` repository, the index must have
    `attestation-manifest` entries, and `--format '{{json .Provenance}}'`
    must show the Docker Official Images build.
  - `node --version` in a container of the new digest must be listed in
    `https://nodejs.org/dist/index.json` and must not be older than the
    current pin.
  - **Before** you replace the digest, build the current content once, on
    `main` with the current pin
    ([ADR 0029](docs/decisions/0029-node-image-bump-verification.md)).
    In Git Bash, from the repo root on the bump branch (still the same
    commit as `main`, clean), in the terminal you keep for the whole bump:

    ```sh
    export REL="$(mktemp -d)" OLD_M="$(git rev-parse main)"
    bash scripts/release/release.sh image-bump-build --ref main --commit "$OLD_M" --dir "$REL"
    mv "$REL/out" "$REL/old"
    ```

    `image-bump-build` runs the [step 2](#2-build-container-no-credential)
    build with `MODE=image-bump`: the release commands (`pnpm pack:check`),
    with no registry lookup, into the `mktemp -d` folder only. It asks for
    no token and changes nothing outside that folder.

  - Replace the digest in `scripts/release/sh/pins.sh` (the only place it
    is written). Record the old and new index digests and the `linux/amd64`
    manifest digest in the PR. Commit it, then
    `export M="$(git rev-parse HEAD)"`.
  - Run
    `bash scripts/release/release.sh image-bump-build --ref "$(git rev-parse --abbrev-ref HEAD)" --commit "$M" --dir "$REL"`
    **twice**, each run on its own (nothing else heavy on the machine).
    Each run deletes `$REL/out`, so save the first file before the second
    run with `cp "$REL/out/INTEGRITY.txt" "$REL/integrity-run1.txt"`, then
    `diff "$REL/integrity-run1.txt" "$REL/out/INTEGRITY.txt"` must print
    nothing. The two runs must be identical. Their values are the new
    baseline; record them in the PR.
  - Check the content in a container of the **old** image, offline and
    read-only. `scripts/release/same-content.ts` compares the old and the
    new tarballs per package: the same entry paths, entry types and sha512
    per file, gzip bytes ignored:

    ```sh
    ( set -euo pipefail
      export MSYS_NO_PATHCONV=1
      PIN() { git show "$1":scripts/release/sh/pins.sh | sed -n "s/^NODE_IMAGE='\(node:[^']*\)'\$/\1/p"; }
      OLD_NODE_IMAGE="$(PIN "$OLD_M")"; NEW_NODE_IMAGE="$(PIN "$M")"
      [[ "$OLD_NODE_IMAGE" =~ ^node:24@sha256:[0-9a-f]{64}$ ]] || { echo 'OLD_NODE_IMAGE is not a pinned Node 24 digest'; exit 1; }
      [[ "$NEW_NODE_IMAGE" =~ ^node:24@sha256:[0-9a-f]{64}$ ]] || { echo 'the new NODE_IMAGE is not a pinned Node 24 digest'; exit 1; }
      [ "$OLD_NODE_IMAGE" != "$NEW_NODE_IMAGE" ] || { echo 'the old and new pins are the same'; exit 1; }
      [ "$(git rev-parse HEAD)" = "$M" ] && [ -z "$(git status --porcelain)" ] || { echo 'check out the committed bump (M) first'; exit 1; }
      for d in "$REL/old" "$REL/out"; do [ -d "$d" ] && [ ! -L "$d" ] || { echo "$d is missing or a symlink"; exit 1; }; done
      S="$(pwd)"; H="$REL"
      if command -v cygpath >/dev/null; then S="$(cygpath -m "$S")"; H="$(cygpath -m "$REL")"; fi
      out="$(docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges \
        -v "$S:/src:ro" -v "$H/old:/old:ro" -v "$H/out:/new:ro" -w /src \
        "$OLD_NODE_IMAGE" node scripts/release/same-content.ts /old /new)" || { echo 'same-content failed: stop the bump'; exit 1; }
      printf '%s\n' "$out"
      printf '%s\n' "$out" | grep -qx 'same-content: ok' || { echo 'no same-content: ok: stop the bump'; exit 1; }
    )
    ```

    It must print three `<file> content-sha512-...` lines and
    `same-content: ok`; record them in the PR. Any difference, error or
    non-zero exit stops the bump: the new image changes what is packed.
    Review the paths it prints; never re-run it with another old build to
    get it green. This is a regression check that the new image packs the
    same content. The provenance check above stays the defence against a
    tampered image.

  - The bump never compares the sha512 values with the old digest's values
    or with the published `dist.integrity`: a new image can ship a
    different zlib, which changes the bytes but not the content (see
    [Known limits](#known-limits)). The next packages release (with a
    version bump) publishes tarballs built on the new digest, and the #92
    check of the [Dry run (QA)](#dry-run-qa) applies from that version on.
    Then run `rm -rf "$REL"` and `unset M OLD_M REL`.

Bump the gitleaks image the same way, in its own reviewed PR:
`docker buildx imagetools inspect zricethezav/gitleaks:<tag>` shows the new
index digest, and the step 0 scan with the new `GITLEAKS_IMAGE` still
prints `no leaks found`.

The `sync-release` builder of [step 6](#6-the-server-image-on-the-host)
runs the BuildKit image `BUILDKIT_IMAGE` of `pins.sh`, pinned by tag and
digest. When you start each release, check the
[moby/buildkit security advisories](https://github.com/moby/buildkit/security/advisories):
if the pinned version is affected, bump it first, in its own PR. Bump it
only in its own reviewed PR: `docker buildx imagetools inspect moby/buildkit:<vX.Y.Z>`
on a release tag (never `latest`, `buildx-stable-1`, `master`, `nightly`
or an rc) must show the new index digest with `attestation-manifest`
entries, and `--format '{{json .Provenance}}'` must show the build from
`https://github.com/moby/buildkit.git#refs/tags/<vX.Y.Z>`. Replace
`BUILDKIT_IMAGE` in `pins.sh` (every `docker buildx create` the script runs
and both builder checks read it), record the old and new index digests in
the PR, and on the host run `docker buildx rm sync-release` before the next
release (the script offers to create it again on the new pin).

## Running the script

From the repo root, in Git Bash (or bash on Linux and macOS):

```sh
bash scripts/release/release.sh phase-a [--dry-run]
bash scripts/release/release.sh phase-b --version X.Y.Z [--pr N] [--dry-run]
bash scripts/release/release.sh reader --version X.Y.Z [--commit <40 hex>] [--accept-unfixed N[,N...]] [--dry-run]
bash scripts/release/release.sh image-bump-build --ref <ref> --commit <40 hex> --dir <mktemp -d folder>
bash scripts/release/release.sh --help
```

- **Check out the release commit yourself.** Run a live `phase-b` or
  `reader` from a clone with no local changes, at the commit you release
  (`git switch --detach <M>`, or the tag on a resume), started from that
  clone's root. Never run a live subcommand from a PR branch or from
  another clone. The script checks this: it stops unless it is the
  `release.sh` of the clone you are in, its files are tracked and equal to
  `HEAD` (no local edit, no assume-unchanged or skip-worktree bit), the tree
  is clean and `HEAD` is the commit being released. These checks catch
  mistakes, not malice: a modified script could simply skip them, so the
  control is that you run the reviewed code at the released commit.
- **A live run needs a terminal.** Without one on standard input it stops at
  once: `a live release needs a terminal (run it yourself in Git Bash); for
QA use --dry-run`. Every tag, push, publish, login, release and folder
  removal waits for a `[y/N]` (anything but `y` is No); the revocation
  questions want the exact word `yes`. A token is read only at its own
  prompt, never as an argument or from the environment.
- **It refuses a changed shell in a live run.** Exported shell functions,
  `BASH_ENV`/`ENV`, `DEBUG`/`ERR`/`RETURN` traps, `errtrace`/`functrace`,
  the `GIT_DIR`-style overrides, `GIT_CONFIG_COUNT`/`GIT_CONFIG_PARAMETERS`
  `DOCKER_HOST`/`DOCKER_CONTEXT`, `GH_REPO`/`GH_HOST` and `BUILDX_BUILDER`
  each stop it, with the name; start a fresh terminal without them. A dry
  run only warns. It also clears `CDPATH`. Before every token prompt it
  shows the current Docker context (`docker context show`, read before the
  logins' temporary config): tokens go only to the engine of the context
  you expect.
- **`--dry-run`** runs the same checks without a tag, a token, a login, a
  push or a publish, in its own `mktemp -d` folder that it removes on exit.
  It runs with or without a terminal (that is how QA runs it), never asks a
  `[y/N]` (it would stop with "confirm reached in a dry run"), and prints
  `[dry run] skipped: ...` for every step it does not run and
  `[dry run] auto-answered: ...` for every informational question. It never
  reads, resumes or removes a live `$HOME/sync-release-*` folder.
- **Resume.** A live run keeps its progress in `state` inside its release
  folder (`$HOME/sync-release-$V`, or `$HOME/sync-release-reader-$RV`):
  `key=value` lines, mode 600, never a secret, never run as code. Run the
  same command again; it lists the done steps and asks
  `Resume at the next step? [y/N]`. Each step still checks reality before it
  acts (the tag on origin, what npm already has, an existing GitHub
  release). A token the earlier run asked for whose revocation was never
  confirmed (`step4_token`, `step6_token` or `r4_token` still `requested`)
  makes the run start with the revocation question. A damaged state file
  stops the run: see [Manual recovery](#manual-recovery).
- Exit codes: `0` done, `1` a check failed or you said No (it says which
  check), `2` a usage error.

## Phase A: the release PR

1. Every user-visible change adds a changeset (`pnpm changeset`) in its PR.
2. On a release branch with a clean tree:
   `bash scripts/release/release.sh phase-a`. It lists the pending
   changesets and, after a `[y/N]`, runs `pnpm changeset version`. That
   bumps the fixed group (protocol, client, react, server) to one version
   and writes the `CHANGELOG.md` files; the script checks the four versions
   agree and that nothing else changed (the four `package.json`, the four
   `CHANGELOG.md` and the consumed `.changeset/*.md` files only), stages
   those by name and, after a `[y/N]`, commits them as
   `chore(release): version packages for X.Y.Z`. It then offers the
   [dry run](#dry-run-qa) and the push of the branch (never `main`).
3. Open the PR, review the versions and changelogs, and merge it yourself.
   The script only reports the PR's state (read-only); it never waits for a
   reviewer, merges, approves or closes. What `main` then says is exactly
   what gets released.

## Phase B: release (maintainer only, after the merge)

Check out the merge commit you release (see [Which PR](#which-pr)) in a
clean clone, then from its root:

```sh
git switch --detach <merge commit>
bash scripts/release/release.sh phase-b --version X.Y.Z --pr N
```

It checks the version (`X.Y.Z` only), takes the merge commit `M` of `--pr`,
and stops unless `M` is on `origin/main`, the four `package.json` files are
at the version in `M`, the tree is clean and `HEAD` is `M`. Then it creates
the release folder `$HOME/sync-release-$V` (`chmod 700`) and runs steps 0
to 8 in order, each recorded in the state file when it finished. A bad
version stops it before any folder is built from it.

`$HOME/sync-release-$V` holds the bundle, the checked tarballs, the step 6
clone, the release notes draft and the state file. It is fixed per version,
so a resumed run finds the same folder. The script refuses a `HOME` that is
empty, `/` or relative, and a folder that is, contains or is inside the
repo (so it is outside the working copy as long as the repo is not checked
out at `$HOME` itself). Nothing secret is ever written there: the npm token
goes only into the publish container, and the registry logins only into
step 6's temporary `DOCKER_CONFIG`. `chmod 700` keeps other users out on
Linux and macOS; on Windows it does nothing in Git Bash, and the user
profile's permissions do that.

### Which PR

`PR` is the **merged PR whose merge commit you release**. Normally that is
the release PR of Phase A. When there is no separate release PR (the
versions reached `main` through another PR), or other PRs were merged after
it, use the newest merged PR on `main`: 1.0.0 was the merge commit of #68
(`d37f1b3`), not of the PR that set the versions. Without `--pr`, the
script lists the candidates (`gh pr list --state merged --base main` with
each `mergeCommit`) and asks for the number.

A merge commit that is not on `origin/main`, or where any of the four
`package.json` files is not at `V`, stops the script, so a wrong pick stops
there.

### Resume in another terminal

Run the same command again in a new terminal, from the same clone at the
same commit. The state file replaces the old `export M=...` lines: after
step 1, the script takes `M` from the tag step 1 made
(`refs/tags/v$V^{commit}`), checks it is a full commit on `origin/main` and
equal to the commit in the state file and to `HEAD`, and never runs step 1
again. Check that `M` equals the one in the release notes draft.

A token never survives a run, so a resume always starts the credential
step again (step 3 for npm, the step 6 push) with a new token.

### 0. First release only: ownership checklist (before the repo goes public)

The script asks whether this is the first release (default No). If yes, it
asks you to confirm each item below, runs the secret scan, and waits until
the repository is public. Do all of this **before** the repository is made
public:

- [ ] npm: signed in on the host for these checks only, `npm whoami`
      prints **your** npm user `moshe-winberg` (`mosherw` is the npm
      organization that owns the scope, not a user),
      `npm org ls mosherw` lists `moshe-winberg` as `owner`, and
      `npm access list packages @mosherw` shows the scope's packages.
      Account 2FA is on for **"Authorization and writes"** (a security key
      if available, else TOTP) and recovery codes are stored offline.
      End the checks with `npm logout`, then check that the account's
      Access Tokens page lists **no** token (no classic, no older granular
      tokens and no session left by these checks).
- [ ] Docker Hub: `moshewin` is your Docker Hub **username** (Account
      settings), not an organization; step 6 logs in with `-u moshewin`.
      The public repository `moshewin/sync-system-server` exists under that
      account. The old Docker Hub namespace `mosherw` is held only as an
      empty placeholder against look-alikes: never push to it.
- [ ] GHCR: the `ghcr.io/mosherw` namespace is your GitHub account.
- [ ] Scan the full history for secrets with the pinned gitleaks image
      (`GITLEAKS_IMAGE` in `pins.sh`); the script runs it from the repo root.
      The repo is mounted read-only, the container has no network and gets
      no credentials, and `--redact` keeps any value out of the output. It
      must print `no leaks found`. Gitleaks reads the reviewed false
      positives from the root `.gitleaksignore` with no flag. A new
      finding is either a real secret (stop: rotate it; history is not
      rewritten without a decision) or a test value (add its fingerprint
      in a reviewed PR, per
      [ADR 0022](docs/decisions/0022-secret-scan-suppressions.md)).
- [ ] Check the repo settings (Actions secrets, environments, deploy keys)
      and the issue and PR comments for secrets.
- [ ] History is **not** rewritten (decided at #37 Gate 2: the personal
      author email stays in old commits). `git config user.email` is the
      GitHub noreply address. `.claude.zip` is untracked.
- [ ] Enable GitHub private vulnerability reporting (Settings, Security;
      see [`SECURITY.md`](SECURITY.md)).
- [ ] Then make the repository public. The package metadata links to it.

### 1. Tag on the host

With your normal git credentials; nothing goes into a container. This is
the only git write of the release. The script fetches `origin`, checks the
merge commit again (on `origin/main`, the four versions, equal to the state
file and to `HEAD`), and after a `[y/N]` creates the annotated tag `v$V` on
`M` and pushes only that tag (`refs/tags/v$V`). A tag that already exists on
the same commit (a re-run) is accepted and never moved; a tag on another
commit stops the run. Note `M` in the release notes draft: a
[resumed run](#resume-in-another-terminal) compares against it.

### 2. Build container (no credential)

Builds and checks the tagged commit from a `git bundle` (objects and refs
only: no remote, no credential), with a Redis sidecar for the Redis tests,
then keeps the three checked tarballs and prints their integrity lines
(not with `MODE=check`). Inside the container it clones the bundle, checks
the commit and a clean tree, then runs `corepack enable`,
`pnpm install --frozen-lockfile`, `pnpm audit --audit-level=high`,
`pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` and `pnpm smoke`,
and finally `pnpm pack:check --out /out`.

`corepack enable` checks the pnpm download against the `sha512` in the root
`package.json`. The tests run with `CI=true`, so the Redis suites cannot be
skipped. Keep the three printed `sha512-...` lines.

`MODE` is `release` (this step of Phase B), `dry-run`
([Dry run (QA)](#dry-run-qa): the #92 registry comparison), `image-bump`
or `check` (reader
[R2](#r2-checks-in-the-build-container-no-credential): all checks, no npm
package packed or compared). Only the Node image bump in
[Before you start](#before-you-start) uses `image-bump`
(`release.sh image-bump-build`): it runs the same commands as `release`
(`pnpm pack:check`, no registry lookup, no `npm publish --dry-run`)
([ADR 0029](docs/decisions/0029-node-image-bump-verification.md)). The
script sets `MODE` itself for each subcommand; no value comes from your
shell, and any other value stops the build at once.

The build container needs a Docker engine with at least 2 GB of memory and
nothing else heavy running in it. `pnpm lint` lints one workspace directory at
a time and peaks at about 0.7 GB of heap (#91). Exit code 137 means the engine
ran out of memory: stop the other containers or give Docker more memory, and
run the script again (it resumes at step 2).

`pnpm test` includes the CI workflow check, which accepts the paused state
of [ADR 0018](docs/decisions/0018-ci-workflow-while-actions-is-blocked.md)
(the `# CI paused (#54):` marker in `.github/workflows/ci.yml`). While the
workflow is paused, this build container is the only full CI run of the
release commit: it must finish green, and there is no GitHub check to fall
back on.

### 3. Create the npm token (right before step 4, never earlier)

The script prints these rules and waits until you created the token (do not
paste it yet). On npmjs.com: Access Tokens, Generate New Token,
**Granular Access Token**:

- Name `sync-system-release-vX.Y.Z`.
- Expiration: **the shortest custom date offered (1 day)**; 7 days only if
  the form offers no custom date.
- Packages and scopes: **Read and write**, "Only select packages and
  scopes": the three packages from the second release on. For the first
  release (the packages do not exist yet) select the `@mosherw` scope; if
  the form cannot limit a name that does not exist yet, use "All packages"
  (the account owns no other packages, step 0) and note which you used.
- Organizations: no access.
- Allowed IP ranges: your host's current public IPv4 address as `/32` (and
  its IPv6 range if your host reaches npm over IPv6). The publish container
  leaves through the host's NAT, so the address matches. Skip this only if
  the form lacks it, and note that.
- **Bypass two-factor authentication: on.** This is required: the token
  publishes without a one-time password. It is the trade-off accepted for
  ADR 0016 option E2; the limits above and step 5 keep its life short.

Creating the token needs your account 2FA. Before copying it, turn off
clipboard sync across devices (Windows: Settings, System, Clipboard). Copy
the token from the page straight into the step 4 prompt: never into a file,
a password manager, a note or a chat. Right after the paste, clear the
clipboard and the clipboard history (Windows: Win+V, Clear all).

### 4. Publish container (the npm token only)

A fresh container that runs no project code receives only the three
tarballs and `INTEGRITY.txt`. Every check runs **before** the token exists
anywhere: exactly those four files, regular files only, each tarball's
packed name and version, and the sha512 recomputed and compared with
`INTEGRITY.txt`. You confirm the three lines are the ones you kept from
step 2 (type `yes`), then the Docker context, then the script records
`step4_token=requested` and shows the token prompt.

The token goes in once, over `docker exec -i` standard input, into a
mode-600 `/root/.npmrc` of this container, and nowhere else: not in a
command line, an environment variable of a container, a host file or the
shell history. The script checks it is an `npm_` token and that
`npm whoami` is `moshe-winberg`, publishes each tarball by path with
`--access public --ignore-scripts` (skipping what is already on npm), then
logs out and removes the `.npmrc`. On every exit (a failed check, a failed
publish, Ctrl-C) its cleanup logs out and removes the container, and if a
token was entered and the step did not finish, it tells you to revoke it.
After the step the script runs the check itself:
`docker ps -a --filter name=sync-release-publish` must list no container.

`npm publish <tarball>` publishes the bytes `pack:check` verified: pnpm
already replaced the `workspace:*` ranges with the exact version and applied
`publishConfig.exports` when it packed them. Releases always publish these
tarballs by path, never from the workspace and never with Changesets.

If the step stopped after a partial publish, the cleanup already ended the
token's session: revoke that token and run the script again, which starts
at **step 3 with a new token**; the re-run skips what is already published.
Step 5 revokes every token created.

### 5. Revoke the npm token, then verify the registry

On npmjs.com, Access Tokens: delete `sync-system-release-vX.Y.Z` (and any
other token created for this release). Do this **now**, right after the
`docker ps -a` check, even if the cleanup logged out. The page must list
**no** token afterwards. Revoke within minutes; the expiry is only the
backstop. The script waits for you to type `yes` before it goes on.

Then it verifies (anonymous). The check needs no token, so it runs after
the revocation: npm can take minutes to show a new package (at 1.0.0 the
packages of the new scope took about 2-3 minutes), and the token must not
stay alive while you wait. Each attempt is a fresh container with no token,
no environment variable, no volume and no standard input;
`--prefer-online` stops npm from serving a cached "not found" again. It
waits about 5 minutes (30 attempts, 10 s apart). "Not visible yet"
(`E404`, or an empty answer) is **not** an incident: run the script again a
few minutes later. Only a registry value that differs from the checked
tarball is an INCIDENT. Re-running is safe at any time: it only reads. It
must print three `ok` lines before step 6 starts.

Compare the three `expected` values it prints with the three lines in the
release notes draft. Only the stdout of `npm view` is compared, so an npm
notice or warning (stderr) never counts as a different value.

### 6. The server image (on the host)

Build from a fresh clone of the tag, check it, then push one multi-platform
build with the same tags to both registries.

Check first (no credential). It deletes an old clone before cloning, so it
can always be run again. It runs only in the release folder of `V` (or, in a
dry run, the dry run's `mktemp -d` folder), and stops if the folder is not
an existing folder or if it or its `image` folder is a symlink (in Git Bash
a junction counts as one too). It clones the tag, checks the commit and a
clean tree (ignored files included), builds `linux/amd64`, checks that
`/health` reports `V` and the revision label, and only then writes the
commit to `image/checked`, which the push requires.

The push runs on the `sync-release` builder, a BuildKit container whose
image is pinned by tag and digest (`BUILDKIT_IMAGE`). Before the check the
script creates it, after a `[y/N]`, when it is missing
(`docker buildx create --use --name sync-release --driver docker-container`
with the pinned image), and offers `docker buildx rm sync-release` and a new
create when it runs another image. The push keeps buildx's builder list in
your host config (`BUILDX_CONFIG`) while the logins go only to a temporary
`DOCKER_CONFIG` (into which it copies only your Docker contexts' names and
endpoints, `contexts/meta`, so buildx can reach the builder's engine; no
credentials, no TLS keys), and builds with `--builder sync-release`. Before
the first token prompt it stops unless `sync-release` is a single
`docker-container` node named `sync-release0`, bootstraps it (this may pull
the pinned image with the Docker Hub login your host config already has; no
new credential, since the logins have not happened yet), and stops unless
`buildx_buildkit_sync-release0` runs exactly the pinned reference; each stop
tells you to run `docker buildx rm sync-release` and create the pinned
builder again. Right before `docker buildx build`, after the logins, it
checks the builder again the same way, without bootstrapping it, because
the logins reach BuildKit only with the build; if it stops there, the
cleanup has logged out, and you revoke both tokens. So the pinned BuildKit,
and no other builder, receives the registry logins and pushes the image.
The default builder (Docker Desktop's `docker` driver) uses the BuildKit
built into Docker itself, which is updated with Docker, not by this pin;
the push never uses it.

Create the builder and run the push with the same current Docker context
(`docker context show` prints it; the script shows it before each token
prompt): its `docker inspect` reads the engine of the current context, while
the build runs on the engine the builder stored when it was created, so only
then does the check look at the BuildKit that receives the logins.

Create two tokens right before the push, each with the shortest expiry
offered (a custom date of the next day; never "No expiration"):

- GitHub: a **Tokens (classic)** personal access token from
  `https://github.com/settings/tokens/new?scopes=write:packages` (that link
  ticks only `write:packages`, which adds `read:packages`). Before you
  generate it, check the scope list: only `write:packages` and
  `read:packages` may be ticked. GitHub's form can tick `repo` along with
  it: if `repo` is ticked, **untick `repo`**. A `repo` token could push
  code and move tags. A fine-grained token (`github_pat_...`) is not an
  alternative: GHCR refuses it with "The token provided does not match
  expected scopes". A classic token can write every package your account
  can, so it is revoked right after the push. The script refuses a token
  that does not start with `ghp_`, and asks GitHub for the token's scopes
  (`X-OAuth-Scopes` of `https://api.github.com/user`, the token sent on
  stdin, never as a command argument): it accepts only `write:packages`,
  alone or with the `read:packages` it implies (GitHub may list either),
  refuses any other scope set, and stops if it cannot check them.
- Docker Hub: Account settings, Personal access tokens, "Read & Write" (not
  "Read, Write & Delete").

**Before the push block** runs, the script prints what your platform's
credential helper lists (registry URLs and user names, no secrets): Docker
Desktop `docker-credential-desktop list`, Windows
`docker-credential-wincred list`, macOS `docker-credential-osxkeychain list`.
Look at `~/.docker/config.json` too.

Then the push. It requires the check marker for `M` and checks the clone
again (a resumed run must not push a stale one), and that the folder is the
release folder of `V` and nothing in it is a symlink, so the image is built
only from your own `chmod 700` folder (a dry run never reaches the push).
The registry logins use a temporary `DOCKER_CONFIG` (never under the
release folder), and the cleanup is set before the first login so both
logouts and the removal of the config run on every exit. It records
`step6_token=requested` before the first prompt, pushes `X.Y.Z`, `X.Y`, `X`
and `latest` to `ghcr.io/mosherw/sync-system-server` and
`docker.io/moshewin/sync-system-server` in one build, and records the
manifest-list `Digest:` both registries show (it is the same image).

After the push, the script prints the same credential helper lists again;
look at `~/.docker/config.json` again:

- `ghcr.io` must not be listed. If it is, run `docker logout ghcr.io`.
- Any other entry that is new since the list before the push: run
  `docker logout <registry>` for it.
- `index.docker.io` (`https://index.docker.io/v1/`) cannot be checked this
  way. Docker Desktop keeps its own Docker Hub sign-in under that key, and
  the push's `docker login docker.io` can write the release token under
  the same key, replacing it. So that entry cannot be told apart from a
  leftover release login, and comparing it with the list from before the
  push proves no logout. Do not run `docker logout docker.io` just to clear
  it: that signs Docker Desktop out and proves nothing either. **Revoking
  the Docker Hub token (below) is the control, and it is mandatory.**
  - If Docker Desktop shows you signed out of Docker Hub after the push
    (the cleanup's logout removed the shared entry), sign in again from
    Docker Desktop if you want; that is its own sign-in, not the release
    token.
  - If Docker Desktop still shows you signed in and you did not sign in
    again yourself, treat the entry as possibly the release token: revoke
    the token, then sign out and back in from Docker Desktop so its own
    sign-in replaces the entry.

Then **revoke both registry tokens** (GitHub, Settings, Developer settings,
Personal access tokens, Tokens (classic); Docker Hub, Account settings,
Personal access tokens) and type `yes`. This is mandatory whatever the lists
show: it makes any copy of a release token useless, wherever it was left.

Finally the script offers to switch the host back from the release builder,
so later builds do not keep running on a pinned BuildKit that ages:
`docker buildx use default` (or the builder you used before, e.g.
`desktop-linux`). Say No if the reader release follows; otherwise also run
`docker buildx rm sync-release` when you no longer need it.

### 7. GitHub release notes

The script writes `notes.md` in the release folder: the version's section
from `apps/sync-server/CHANGELOG.md` at `M` (the same text as in the
packages' changelogs), then the three integrity lines kept from step 2 and
the image's manifest-list digest from step 6, so users can pin and compare:

```md
**Verify**

npm `dist.integrity`:

- mosherw-sync-system-protocol-X.Y.Z.tgz sha512-...
- mosherw-sync-system-client-X.Y.Z.tgz sha512-...
- mosherw-sync-system-react-X.Y.Z.tgz sha512-...

Image `ghcr.io/mosherw/sync-system-server:X.Y.Z` (and docker.io): `sha256:...`
```

It shows the notes and, after a `[y/N]`, runs
`gh release create "v$V" --verify-tag --title "v$V" --notes-file notes.md`.
`--verify-tag` refuses when the tag is not on origin. An existing release is
left as it is.

### 8. After the release

- First release only: set the GHCR package `sync-system-server` public
  (GitHub, Packages, Package settings). On npmjs.com set each of the three
  packages' **Publishing access** to "**Require two-factor authentication or
  a granular access token with bypass 2FA enabled**". That is the setting
  this process needs: publishing without a token needs a one-time password,
  and only a granular token with bypass 2FA publishes without one. Do not
  use "Require two-factor authentication and disallow tokens" (it would
  refuse the step 3 token) and never "Don't require two-factor
  authentication".
- Every release: check that the npm Access Tokens page and both
  registries' token lists hold nothing from this release (type `yes`), then
  the script removes the release folder (the image clone and the state file
  are inside it) after a `[y/N]`. It removes exactly
  `$HOME/sync-release-$V` of a valid version, never a symlink, and never by
  a glob.

## Reader image release

The reading app (`apps/reader`) is released on its own, with its own
version, only as a Docker image
([ADR 0023](docs/decisions/0023-reader-version-tag-and-image.md)):
`ghcr.io/mosherw/sync-system-reader` (canonical) and
`docker.io/moshewin/sync-system-reader` (mirror), tags `X.Y.Z`, `X.Y`, `X`
and `latest`, for `linux/amd64` and `linux/arm64`. Its git tag is
`reader-vX.Y.Z`. It is never published to npm (`private: true`). The
[rule](#the-rule) and [Before you start](#before-you-start) apply as for
the packages: the tag and the image push run on the host, the checks run
in the build container with no credential. Only the maintainer runs it;
agents never tag, push an image or create a release.

**Blocked:** list the issues that must be closed before this reader
release in `READER_BLOCKERS` (in `scripts/release/sh/reader.sh`, edited in
a reviewed PR), or leave it empty; R1 enforces the list. 1.0.0 waited for
#27 and #28 (both closed); 1.1.0 has none.

The reader version is bumped by hand in a reviewed PR before this section
is run: `apps/reader/package.json`, `READER_VERSION` in
`apps/reader/src/config/version.ts` and a `## X.Y.Z` entry in
`apps/reader/CHANGELOG.md` (see [`docs/versioning.md`](docs/versioning.md#the-reading-app)).
Check out the commit you tag (`RM`, normally the current `origin/main`) in a
clean clone and run, from its root:

```sh
bash scripts/release/release.sh reader --version X.Y.Z [--commit <RM>]
```

`RV` and `RM` are the reader's own names, so they never mix with the
packages' `V` and `M`. The reader has its own release folder,
`$HOME/sync-release-reader-$RV` (with `image/` for the R3 and R4 clone),
with the same guards as the server's and its own state file.

Optional, before R1: run the [reader dry run](#reader-dry-run-qa) on
`main` at the commit you will tag, so a broken build is found before the
public tag exists.

### R0. First reader release only

The script asks whether this is the first reader release (default No):

- The Docker Hub repository `moshewin/sync-system-reader` exists and is
  public (create it by hand under your Docker Hub **username** `moshewin`).
  Never push the reader to Docker Hub under the GitHub name `mosherw`: that
  is not this project's namespace there.
- On GitHub, the package `sync-system-reader` is created under `mosherw` by
  the first push, private; R6 makes it public.

### R1. Tag on the host

With your normal git credentials; nothing goes into a container. `RM` is
the commit to tag: `--commit`, or else the current `origin/main`. The script
checks that `RM` is on `origin/main` and carries the reader version (the
three version files, and `private: true`), then checks every blocker issue:
it must be closed as completed, and the merge commit of every pull request
that closed it must be in `RM`. An issue closed without a pull request asks
you to confirm by hand (type `yes`). An issue closed as anything but
completed (`NOT_PLANNED`, `DUPLICATE`) stops the run, unless you pass it
with `--accept-unfixed` (for example `--accept-unfixed 28`) after deciding
that the release does not need it. Then, with `HEAD` at `RM` and after a
`[y/N]`, it creates `reader-v$RV` on `RM` and pushes only that one tag.

### R2. Checks in the build container (no credential)

The [step 2](#2-build-container-no-credential) build (full install, audit,
lint, typecheck, tests with Redis, build and smoke of the tagged commit),
on the reader tag, with `MODE=check`. It must finish green. `MODE=check`
packs or compares no npm package, so it does not depend on whether
`packages/*` changed since their last release. The npm integrity check
against the registry (#92) belongs to the packages release and its
[dry run](#dry-run-qa) only.

### R3. Check the image (no credential)

Builds `linux/amd64` from a fresh clone of the tag and checks the running
container: the commit, a clean tree, `/health` with the tag's version, a
non-root user, no source maps, and the labels. Then it builds `linux/arm64`
(build only). Only when every check passed does it write `RM` to
`image/checked`, which R4 requires. The container gets no environment
variable, no mount and no credential.

The arm64 build runs under emulation and takes several minutes. R4 pushes
with the pinned `sync-release` builder; the script creates and checks it
before R3 as in [step 6](#6-the-server-image-on-the-host) (R3 then builds on
it too). Optional: if a scanner is installed, run
`docker scout cves --only-severity critical,high "sync-reader-check:$RV"`
and keep the result with the release notes draft.

### R4. Push the image (on the host)

Create two tokens, each with the shortest expiry offered:

- A GitHub **classic** personal access token from
  `https://github.com/settings/tokens/new?scopes=write:packages` (that link
  ticks only `write:packages`). Before you generate it, check the scope
  list: only `write:packages` (and the `read:packages` it implies) may be
  ticked. GitHub's form can tick `repo` along with it; if `repo` is ticked,
  untick it. A `repo` token could push code and move tags. The script
  checks the prefix and the scopes with GitHub as in
  [step 6](#6-the-server-image-on-the-host) and refuses anything else.
- A Docker Hub personal access token with "Read & Write" (not "Read, Write
  & Delete"). Docker Hub tokens are account-wide: this one can also push
  the server image until you revoke it.

Then the push: the same code as step 6's, for the reader image. It refuses
to run unless R3 passed for `RM` on this clone (`image/checked`), checks
the clone's commit and clean tree again before the first login, and checks
the `sync-release` builder before the first token prompt and again right
before `docker buildx build`. The logins use a temporary `DOCKER_CONFIG`,
and the cleanup is set before the first login so both logouts and the
removal of the config run on every exit. It records the manifest-list
digest.

Then check that no registry login is left on the host and **revoke both
registry tokens**, exactly as after
[step 6](#6-the-server-image-on-the-host)'s push; the script waits for
`yes`.

### R5. GitHub release

The script writes `notes.md`: the `## RV` section of
`apps/reader/CHANGELOG.md` at `RM`, then the image's manifest-list digest
from R4:

```md
Image `ghcr.io/mosherw/sync-system-reader:X.Y.Z` (and docker.io): `sha256:...`
```

After a `[y/N]` it runs
`gh release create "reader-v$RV" --verify-tag --latest=false --title "Reader $RV" --notes-file notes.md`.
`--verify-tag` refuses when `reader-v$RV` is not on origin (instead of
creating it on the default branch), and `--latest=false` keeps the
packages' release as "Latest".

### R6. After the reader release

- [ ] Pull by tag works anonymously from both registries, and the digests
      equal R4's: the script pulls both in a temporary, empty
      `DOCKER_CONFIG` (removed on exit) and compares them with the recorded
      digest.
- [ ] First release only: set the GHCR package `sync-system-reader` public
      (GitHub, Packages, Package settings); the script asks.
- [ ] Both registry tokens revoked; no `ghcr.io` or `index.docker.io` login
      left in the credential helper or `~/.docker/config.json` (type `yes`).
- [ ] The script removes `$HOME/sync-release-reader-$RV` after a `[y/N]`.
- [ ] Switch the host back from the release builder: the script offers
      `docker buildx use default` (or use the builder you used before), or
      run `docker buildx rm sync-release`.

### Reader dry run (QA)

R1's version-file checks, R2 and R3 without a tag, a token, a login or a
push. From the repo, on the PR's branch (committed: the dry run clones it):

```sh
bash scripts/release/release.sh reader --dry-run
```

It reads `RV` from `apps/reader/package.json` at `HEAD`, runs R2 with
`MODE=check` on the branch, then R3 from your local clone (`file://` with
the `cygpath -m` form in Git Bash) in a `mktemp -d` folder that it removes
on exit. It builds `linux/amd64`, checks `/health`, the user and the
labels, and builds `linux/arm64`. It never runs R1's tag, R4 or R5.

Then it runs the container smoke of the mounted folder (#177) against the
image R3 just built and checked: `IMAGE=sync-reader-check:X.Y.Z bash
apps/reader/tools/smoke/mounted-resources.sh`, with `MSYS_NO_PATHCONV`
unset (the smoke sets it itself for `docker`), builds nothing and must end
with `PASS`. It also prints the memory peak of a folder
at the limits; it must stay under 200 MiB (`--memory 256m`).

## Dry run (QA)

The same steps without a tag, a token, a login, a push or a publish (AC54).
From the repo, on the release PR's branch (committed: the dry run clones
it):

```sh
bash scripts/release/release.sh phase-b --dry-run
```

It reads `V` from the four `package.json` files at `HEAD` (they must
agree) and works in a new `mktemp -d` folder, never the release folder of
the same `V`:

1. **Step 2** with `MODE=dry-run` on the branch. The build container runs
   `pnpm release:dry-run` (no token, no `.npmrc`) and prints the three
   integrity lines. For each checked tarball it first asks
   `https://registry.npmjs.org` whether that exact version is published
   (#92):
   - **Not published** (404): `npm publish <tarball> --dry-run`, as before.
   - **Already published** (for example on the release tag after step 4):
     no `npm publish`; it compares the tarball's sha512 with the published
     `dist.integrity` and prints `already on npm, integrity matches`.
   - A **mismatch** fails the run: the checkout does not reproduce what is
     on npm. Run it on the released tag, or bump the version.
   - A **registry error** (network, timeout, any other status, a bad
     answer) fails the run too; re-run it later. So does
     `NODE_TLS_REJECT_UNAUTHORIZED=0`. Never treat a failed run as passed.
2. **Step 4** up to the token: the same checks in the publish container,
   the integrity question auto-answered (and printed), no token prompt.
   Then `docker ps -a --filter name=sync-release-publish` must list no
   container.
3. **Step 6's check** from your local clone instead of GitHub: `file://`
   with the `cygpath -m` form in Git Bash (the script sets
   `MSYS_NO_PATHCONV=1`). It clones the branch, checks `M`, builds
   `linux/amd64` with `--load` and checks that `/health` reports `V`. It
   accepts only its own `mktemp -d` folder. It never pushes.
4. The release notes draft, printed; the GitHub release is skipped.

## Manual recovery

- **Resume:** run the same command again (see
  [Running the script](#running-the-script)); it starts at the first step
  not recorded as done.
- **A stuck container:** `docker rm -f sync-release-publish` (step 4),
  `docker rm -f sync-release-build sync-release-redis` and
  `docker network rm sync-release-net` (step 2),
  `docker rm -f sync-release-health` or `sync-reader-health` (the image
  checks). The script's cleanup does this on every exit; do it by hand only
  after a killed terminal.
- **Tokens:** if in doubt, revoke every token created for this release
  (npmjs.com Access Tokens; GitHub Tokens (classic); Docker Hub Personal
  access tokens) and create new ones when the script asks.
- **The builder:** `docker buildx use default` switches the host back;
  `docker buildx rm sync-release` removes the release builder (the script
  creates it again on the pin when needed).
- **A damaged state file:** the script stops and names the line. Look at
  `$HOME/sync-release-$V/state` (or the reader's) by hand: it holds only
  `key=value` lines, never a secret. Compare it with reality (the tag on
  origin, the packages on npm, the image digests, the GitHub release), fix
  or remove the wrong line, and run again. To start over, remove the whole
  release folder by hand; a token still `requested` there means: revoke it
  first.

## Residual risk

- The tarballs are built in the build container, so a compromised
  development dependency could still change `dist/` before packing and print
  matching integrity values. `pack:check` limits which files ship, not their
  content. The two-container split removes credential theft and
  self-republishing; content integrity rests on the frozen, audited
  lockfile, as in CI. (Comparing the hashes with an independent second build
  was considered and not adopted.)
- The npm token is a bearer credential that publishes without a one-time
  password. It is exposed on the npmjs.com page, the clipboard, one host
  shell variable and the publish container, and it is bounded by the package
  or scope limit, the IP allowlist, the short expiry and revocation within
  minutes (step 5). A host compromised during those minutes could use it.
- Registry tokens are exposed the same way, briefly, on the host; they are
  scoped, short-lived and revoked after the release.
- The script's own checks (that it is the reviewed, unmodified code of the
  clone you are in, at the released commit, in an unchanged shell) catch
  mistakes, not malice: a modified script, or a shell or `PATH` that someone
  else controls, could skip or fake them. They are not a defence against a
  compromised host. Run it yourself, from a clean clone at the commit you
  release, in a fresh terminal.

## Known limits

- No npm provenance (`npm audit signatures` shows the packages as unsigned),
  and no image signature or SBOM. The release notes' integrity values and
  digest are the way to verify.
- Moving to automation later, once GitHub Actions is available: npm trusted
  publishing (OIDC) with `--provenance` from a workflow replaces the step 3
  token; `docker/build-push-action` with provenance and SBOM attestations
  replaces step 6's push. The checks (`pack:check`, `smoke`) stay the same.
- The tarball integrity values are identical across pack runs of the same
  commit in the pinned image on a linux/amd64 Docker engine (tag names that
  resolve to the same linux/amd64 manifest give the same bytes). This holds
  because `pack:check` refuses a published package with two `workspace:`
  ranges in one dependency map (pnpm 10 writes those keys in the order its
  disk reads finish, which made react's value flip between runs) and
  refuses any pnpmfile. A build on another host OS (the gzip header's OS
  byte) or in a new image digest (Node's bundled zlib) still gives
  different values for all three tarballs, while their content stays the
  same. The integrity check itself stays within one build: step 4
  recomputes the values from the same files that step 2 hashed. Identity
  across runs is a property, used for the post-bump baseline, not the check
  ([ADR 0020](docs/decisions/0020-deterministic-packed-manifests.md), #53).
  So the Node image bump runs step 2 with `MODE=image-bump` (no registry
  comparison) and checks the content with `same-content.ts` in the old
  image, a regression check, not a tamper defence
  ([ADR 0029](docs/decisions/0029-node-image-bump-verification.md)).
  After a bump, a Dry run (QA) on a commit whose versions are already on
  npm fails the #92 comparison until the next version: run QA dry runs on
  the release PR, where the versions are not published yet.
- Every `pnpm pack` the release scripts run (`pack:check`,
  `release:dry-run`, `smoke`) passes `--config.ignore-pnpmfile=true`, so no
  pnpmfile hook can rewrite a packed `package.json`, whichever route names
  it: a root `.pnpmfile.cjs`, `pnpmfile` or `global-pnpmfile` in `.npmrc`
  or `pnpm-workspace.yaml`, a `configDependencies` pnpm plugin, an env var,
  or a user or global rc file. `pack:check` also still fails early on a root
  `.pnpmfile.cjs` or a pnpmfile env var (either spelling, `-` or `_`). That
  includes a `pnpmfile` set in `.npmrc` or `pnpm-workspace.yaml`: `pnpm run`
  exports it to the script as `npm_config_pnpmfile`, so `pnpm pack:check`
  fails closed on it too (a test pins this, so a pnpm change that drops the
  export shows up). What
  this does not cover: the outer `pnpm pack:check`, `pnpm smoke` and
  `pnpm install` processes themselves still load a configured pnpmfile or
  config-dependency plugin and run its code (it cannot change the packed
  bytes, but it can change files). So a release-PR reviewer treats any diff
  that adds a `pnpmfile`, `globalPnpmfile` or `global-pnpmfile` setting, a
  `.pnpmfile.cjs`, or a `configDependencies` entry as release-relevant and
  checks it before the merge
  ([ADR 0021](docs/decisions/0021-pack-with-pnpmfiles-ignored.md), #63).
  Before packing anything, `pack:check`, `release:dry-run` and `smoke`
  check that `pnpm --version` equals the version the root `package.json`
  `packageManager` pins (the one ADR 0021 verified the flag with), and stop
  without packing otherwise, for example when a global pnpm of another
  version is on `PATH` (#69).
- The release scripts are bash. They run on the host and need Git Bash on
  Windows; the static tests of `scripts/release/release-sh.test.ts` always
  run, the behavioural ones run where `bash` is Git Bash or a Linux bash
  (`RELEASE_SH_BASH_TESTS=1` on Windows), and the Docker-backed dry run only
  with `RELEASE_DRY_RUN_DOCKER=1`.
