#!/usr/bin/env bash
# Phase B of RELEASING.md (steps 0-8), its dry run, and the Node image bump
# build (ADR 0037). Sourced by release.sh, never run.

# --- live run -----------------------------------------------------------------

# Preconditions (each failed check is named), the release folder, the state
# file (resume), then the steps in order.
phase_b_main() {
  local TAGGED=''
  if [ "$DRY_RUN" = 1 ]; then
    phase_b_dry_run
    return 0
  fi
  require_live
  V="$ARG_VERSION"
  check_version "$V"
  PR="$ARG_PR"
  MODE=release
  REF="v$V"
  SRC_URL='https://github.com/MosheRW/sync-system.git'
  require_reviewed_code
  git fetch origin || die 'git fetch origin failed'
  if [ -z "$PR" ]; then
    say 'The merged PR whose merge commit you release (RELEASING.md "Which PR"):'
    gh pr list --state merged --base main --limit 10 --json number,title,mergedAt,mergeCommit \
      --jq '.[] | "\(.number) \(.mergedAt) \(.mergeCommit.oid[0:7]) \(.title)"' || die 'gh pr list failed'
    read -r -p 'Which merged PR do you release? Number: ' PR || PR=''
    [[ "$PR" =~ ^[1-9][0-9]*$ ]] || die 'not a pull request number'
  fi
  M="$(gh pr view "$PR" --json mergeCommit --jq .mergeCommit.oid)" || die "gh pr view $PR failed"
  [[ "$M" =~ ^[0-9a-f]{40}$ ]] || die 'the PR has no merge commit'
  git merge-base --is-ancestor "$M" origin/main || die 'the merge commit is not on origin/main'
  phase_b_versions_guard "$M"
  require_clean_head "$M"
  # the release folder: outside the repo, the same in every terminal (C7)
  REL="$HOME/sync-release-$V"
  IMG="$REL/image"
  home_guard
  outside_repo_guard "$REL"
  [ ! -L "$REL" ] || die "$REL is a symlink"
  mkdir -p "$REL" || die "cannot create $REL"
  chmod 700 "$REL" || die "chmod 700 $REL failed"
  release_dir_guard server
  state_open server "$V" "$M" "$PR"
  # resume after step 1: M is the commit of the tag step 1 made (never tag again)
  if state_done step1; then
    TAGGED="$(git rev-parse --verify --quiet "refs/tags/v$V^{commit}")" || die "no tag v$V here although step 1 is done: git fetch origin tag v$V"
    [[ "$TAGGED" =~ ^[0-9a-f]{40}$ ]] || die "no tag v$V here: run step 1 first"
    git merge-base --is-ancestor "$TAGGED" origin/main || die "v$V is not on origin/main"
    [ "$TAGGED" = "$M" ] || die "v$V points at $TAGGED, not at the state's commit $M"
  fi
  phase_b_steps
}

# The four package.json files are at V in commit $1.
phase_b_versions_guard() {
  local p
  for p in packages/protocol packages/client packages/react apps/sync-server; do
    git show "$1:$p/package.json" | grep -q "\"version\": \"$V\"" || die "$p is not $V"
  done
}

# The dispatcher: each step is a plain statement, recorded on the next line (C1).
phase_b_steps() {
  if ! state_done step0; then
    step_0_first_release
    state_set step0 done
  fi
  if ! state_done step1; then
    step_1_tag
    state_set step1 done
  fi
  if ! state_done step2; then
    step_2_build
    state_set step2 done
  fi
  if ! state_done step3; then
    step_3_npm_token
    state_set step3 done
  fi
  if ! state_done step4; then
    step_4_publish
    step_4_no_container_left
    state_set step4 done
  fi
  if ! state_done step5; then
    step_5_revoke
    step_5_verify_registry
    state_set step5 done
  fi
  if ! state_done step6_check; then
    ensure_release_builder
    step_6_check_image
    state_set step6_check done
  fi
  if ! state_done step6_push; then
    step_6_push_image
    state_set step6_push done
  fi
  if ! state_done step6; then
    step_6_after_push
    state_set step6 done
  fi
  if ! state_done step7; then
    step_7_release
    state_set step7 done
  fi
  step_8_after_release
}

# 0. First release only: the ownership checklist, then the secret scan.
step_0_first_release() (
  require_live
  local item
  if ! confirm 'Is this the first release (the repository is not public yet)?'; then
    say 'step 0: not the first release, skipped'
    exit 0
  fi
  for item in \
    'npm: npm whoami is moshe-winberg, npm org ls mosherw lists you as owner, 2FA for "Authorization and writes", recovery codes offline, npm logout, and the Access Tokens page lists no token' \
    'Docker Hub: moshewin is your username and the public repository moshewin/sync-system-server exists; never push to the mosherw placeholder' \
    'GHCR: the ghcr.io/mosherw namespace is your GitHub account' \
    'the repo settings (Actions secrets, environments, deploy keys) and the issue and PR comments hold no secret' \
    'history is not rewritten; git config user.email is the GitHub noreply address; .claude.zip is untracked' \
    'GitHub private vulnerability reporting is enabled'; do
    confirm "Done: $item?" || die "step 0 not done: $item"
  done
  step_0_secret_scan
  say 'step 0: now make the repository public (RELEASING.md step 0), then go on'
  confirm 'Is the repository public now?' || die 'make the repository public, then run release.sh again'
)

# The pinned, offline, read-only gitleaks scan of the full history.
step_0_secret_scan() (
  export MSYS_NO_PATHCONV=1
  local D
  [ -n "${GITLEAKS_IMAGE:-}" ] || die 'GITLEAKS_IMAGE is not set (sh/pins.sh)'
  D="$(pwd)"; if command -v cygpath >/dev/null; then D="$(cygpath -m "$D")"; fi
  docker run --rm --network none -v "$D:/repo:ro" "$GITLEAKS_IMAGE" git /repo --redact || die 'gitleaks did not print no leaks found: stop (RELEASING.md step 0)'
)

# 1. Tag on the host: the verified merge commit, the only git write of the release.
step_1_tag() (
  require_live
  [[ "$V" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die 'set V=X.Y.Z'
  git fetch origin || die 'git fetch origin failed'
  M="$(gh pr view "$PR" --json mergeCommit --jq .mergeCommit.oid)" || die "gh pr view $PR failed"
  [[ "$M" =~ ^[0-9a-f]{40}$ ]] || die 'the PR has no merge commit'
  git merge-base --is-ancestor "$M" origin/main || die 'M is not on origin/main'
  phase_b_versions_guard "$M"
  [ "$M" = "$(state_get commit)" ] || die 'the merge commit is not the state commit'
  require_clean_head "$M"
  tag_and_push "v$V" "$M"
  say "M=$M: note it in the release notes draft"
)

# Creates the annotated tag $1 on commit $2 (y/N) and pushes only that tag.
# A re-run accepts the same tag on the same commit and never moves it.
tag_and_push() {
  require_live
  local TAG="$1" HAVE='' REMOTE=''
  if git rev-parse -q --verify "refs/tags/$TAG" >/dev/null; then
    HAVE="$(git rev-parse "refs/tags/$TAG^{commit}")" || die "cannot read the tag $TAG"
    [ "$HAVE" = "$2" ] || die "$TAG exists locally on another commit: stop"
  fi
  REMOTE="$(git ls-remote --tags origin "refs/tags/$TAG")" || die 'git ls-remote origin failed'
  REMOTE="${REMOTE%%[[:space:]]*}"
  if [ -n "$REMOTE" ]; then
    [ -n "$HAVE" ] || die "$TAG exists on origin but not here: git fetch origin tag $TAG, then run again"
    [ "$REMOTE" = "$(git rev-parse "refs/tags/$TAG")" ] || die "$TAG on origin is not the local tag: stop"
    say "$TAG is already on origin at $2"
    return 0
  fi
  confirm "Create the annotated tag $TAG on $2 and push it to origin (git push origin refs/tags/$TAG)?" || die "not tagged: $TAG"
  if [ -z "$HAVE" ]; then
    git tag -a "$TAG" "$2" -m "$TAG" || die "git tag -a $TAG failed"
  fi
  git push origin "refs/tags/$TAG" || die "git push of $TAG failed"
}

# 2. Build container (no credential): MODE=release on the tag.
step_2_build() (
  MODE=release
  REF="v$V"
  build_container
)

# 3. The npm token rules (prose in RELEASING.md); the token is created now and
# pasted only at step 4's prompt.
step_3_npm_token() (
  require_live
  say "Create the npm token now (RELEASING.md step 3): Granular Access Token named sync-system-release-v$V,"
  say 'shortest expiry (1 day), read and write on the three packages only (first release: the @mosherw scope),'
  say 'organizations: no access, your IP /32, bypass 2FA on. Do not paste it yet: step 4 asks for it.'
  confirm 'Token created (not pasted anywhere)?' || die 'stopped before the npm token: run release.sh again when ready'
)

# The tarball checks of step 4, before any token exists: a fresh publish
# container that runs no project code receives the three tarballs and
# INTEGRITY.txt. File names are literal, never read from INTEGRITY.txt or the
# directory. Called inside the caller's subshell, after its cleanup trap.
publish_checks() {
  local EXPECTED
  docker run -d --rm --name "$C" "$NODE_IMAGE" sleep infinity >/dev/null || die 'cannot start the publish container'
  docker cp "$H/out/." "$C:/release" || die 'docker cp of the tarballs failed'
  EXPECTED="INTEGRITY.txt
mosherw-sync-system-client-$V.tgz
mosherw-sync-system-protocol-$V.tgz
mosherw-sync-system-react-$V.tgz"
  [ "$(docker exec "$C" sh -c 'ls -A /release | LC_ALL=C sort')" = "$EXPECTED" ] || die 'unexpected files in /release'
  [ -z "$(docker exec "$C" find /release -mindepth 1 ! -type f)" ] || die 'not only regular files'
  manifest () { # $1 package name, $2 tarball file name
    docker exec "$C" sh -c 'tar -xOzf "/release/$1" package/package.json | node -e "
      const m = JSON.parse(require(\"fs\").readFileSync(0, \"utf8\"));
      if (m.name !== process.argv[1] || m.version !== process.argv[2]) process.exit(1);" "$2" "$3"' \
      sh "$2" "$1" "$V" || die "$2: packed name or version is wrong"
  }
  manifest @mosherw/sync-system-protocol "mosherw-sync-system-protocol-$V.tgz"
  manifest @mosherw/sync-system-client "mosherw-sync-system-client-$V.tgz"
  manifest @mosherw/sync-system-react "mosherw-sync-system-react-$V.tgz"
  docker exec "$C" node -e '
    const { createHash } = require("crypto"); const { readFileSync } = require("fs");
    for (const f of process.argv.slice(1)) console.log(f.split("/").pop() + " sha512-" + createHash("sha512").update(readFileSync(f)).digest("base64"));' \
    "/release/mosherw-sync-system-protocol-$V.tgz" "/release/mosherw-sync-system-client-$V.tgz" "/release/mosherw-sync-system-react-$V.tgz" > "$H/recomputed.txt" || die 'cannot recompute the integrity'
  diff "$H/recomputed.txt" "$H/out/INTEGRITY.txt" || die 'integrity differs from INTEGRITY.txt'
  cat "$H/recomputed.txt"
}

# 4. Publish container (the npm token only). Every check runs before the token
# exists; the token goes in once, over docker exec -i stdin, into a mode-600
# /root/.npmrc of this container, and nowhere else.
step_4_publish() (
  require_live
  unset NPM_TOKEN SAME
  local NPM_TOKEN='' SAME='' C=sync-release-publish H=''
  export MSYS_NO_PATHCONV=1
  [[ "$V" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die 'set V=X.Y.Z'
  release_dir_guard server
  H="$REL"; if command -v cygpath >/dev/null; then H="$(cygpath -m "$REL")"; fi
  PROMPTED=0
  # Cleanup on every exit path (failed check, failed publish, Ctrl-C, Ctrl-D,
  # end of step). Each command may fail without skipping the next.
  trap 'unset NPM_TOKEN; docker exec "$C" npm logout >/dev/null 2>&1 || true; docker rm -f "$C" >/dev/null 2>&1 || true; token_reminder npm' EXIT
  publish_checks
  confirm 'Are these the three lines you kept from step 2?' yes || die 'the integrity lines were not confirmed'
  confirm "Docker context: $(docker context show). Ask for the npm token now?" || die 'stopped before the npm token'
  state_set step4_token requested
  # The token: the only hop. read -rs does not echo; printf is a shell
  # builtin, so the token is in no process's argument list.
  flush_input
  PROMPTED=1
  read -rs -p 'npm token, paste the token now: ' NPM_TOKEN; echo
  [ -n "${NPM_TOKEN:-}" ] || die 'no token'
  case "$NPM_TOKEN" in npm_*) ;; *) die 'not an npm granular token' ;; esac
  printf '//registry.npmjs.org/:_authToken=%s\n' "$NPM_TOKEN" | docker exec -i "$C" sh -c 'umask 077 && cat > /root/.npmrc' || die 'the token hand-off to the publish container failed'
  unset NPM_TOKEN
  [ "$(docker exec "$C" npm whoami)" = moshe-winberg ] || die 'npm whoami is not moshe-winberg'

  publish () { # $1 package name, $2 tarball file name; a re-run skips what is already there
    if docker exec "$C" npm view "$1@$V" version >/dev/null 2>&1; then echo "$1@$V already published, skipped"; return 0; fi
    docker exec "$C" npm publish "/release/$2" --access public --ignore-scripts || die "npm publish of $2 failed: start again at step 3 with a new token (the re-run skips what is published)"
  }
  publish @mosherw/sync-system-protocol "mosherw-sync-system-protocol-$V.tgz"
  publish @mosherw/sync-system-client "mosherw-sync-system-client-$V.tgz"
  publish @mosherw/sync-system-react "mosherw-sync-system-react-$V.tgz"
  docker exec "$C" npm logout >/dev/null 2>&1 || true
  docker exec "$C" rm -f /root/.npmrc || die 'cannot remove /root/.npmrc'
  PROMPTED=0
)

# Step 4 after the publish: the publish container is gone.
step_4_no_container_left() (
  local LEFT
  LEFT="$(docker ps -a --filter name=sync-release-publish --format '{{.Names}}')" || die 'docker ps failed'
  [ -z "$LEFT" ] || die "a publish container is left: $LEFT (docker rm -f sync-release-publish)"
  say 'docker ps -a --filter name=sync-release-publish: no container left'
)

# 5. Revoke the npm token (on npmjs.com), confirmed before the registry check.
step_5_revoke() (
  require_live
  say "Revoke the npm token now: npmjs.com, Access Tokens, delete sync-system-release-v$V and every other"
  say 'token created for this release. The page must list no token afterwards.'
  confirm 'Revoked every token created for this release, and the Access Tokens page lists none?' yes || die 'revoke the npm token first, then run release.sh again'
  state_set step5_revoked confirmed
  state_set step4_token revoked
)

# 5. Verify the registry, anonymously (no token, no env, no volume, no stdin),
# about 5 minutes. Only a different value is an incident.
step_5_verify_registry() (
  export MSYS_NO_PATHCONV=1
  local H
  [[ "$V" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die 'set V=X.Y.Z'
  H="$REL"; if command -v cygpath >/dev/null; then H="$(cygpath -m "$REL")"; fi
  verify () { # $1 package name, $2 tarball file name: anonymous registry read, no credential
    local want got attempt
    want="$(awk -v f="$2" '$1 == f { print $2 }' "$H/out/INTEGRITY.txt")"
    [ -n "$want" ] || die "no line for $2 in INTEGRITY.txt (a local problem, not an incident)"
    echo "$2 expected $want"
    for attempt in $(seq 30); do
      if got="$(docker run --rm "$NODE_IMAGE" npm view "$1@$V" dist.integrity --prefer-online 2>"$H/verify-stderr.txt")"; then
        if [ "$got" = "$want" ]; then echo "$1@$V dist.integrity ok"; return 0; fi
        if [ -n "$got" ]; then
          die "$1@$V: dist.integrity differs from the checked tarball: INCIDENT (deprecate, revoke, report)"
        fi
        echo "$1@$V not visible yet (empty answer), attempt $attempt of 30"
      elif grep -q E404 "$H/verify-stderr.txt"; then
        echo "$1@$V not visible yet (E404), attempt $attempt of 30"
      else
        echo "$1@$V: registry not reachable, attempt $attempt of 30"
      fi
      sleep 10
    done
    die "$1@$V is not visible on the registry yet (not an incident): run release.sh again in a few minutes"
  }
  verify @mosherw/sync-system-protocol "mosherw-sync-system-protocol-$V.tgz"
  verify @mosherw/sync-system-client "mosherw-sync-system-client-$V.tgz"
  verify @mosherw/sync-system-react "mosherw-sync-system-react-$V.tgz"
)

# 6. Check the server image (no credential): a fresh clone of REF, a linux/amd64
# build, /health with V. On success writes IMG/checked = M (C8), which the
# push requires.
step_6_check_image() (
  export MSYS_NO_PATHCONV=1
  local D HEALTH='' attempt
  [[ "$V" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die 'set V=X.Y.Z'
  [[ "$M" =~ ^[0-9a-f]{40}$ ]] || die 'set M (step 1)'
  if [ "$DRY_RUN" = 1 ]; then
    dry_dir_guard
  else
    release_dir_guard server
  fi
  D="$IMG"; if command -v cygpath >/dev/null; then D="$(cygpath -m "$IMG")"; fi
  rm -rf "$D/src" "$D/checked"
  mkdir -p "$D" || die "cannot create $D"
  git clone --quiet --branch "$REF" --depth 1 "$SRC_URL" "$D/src" || die 'git clone of the release ref failed'
  [ "$(git -C "$D/src" rev-parse HEAD)" = "$M" ] || die 'the clone is not the release commit'
  [ -z "$(git -C "$D/src" status --porcelain --ignored)" ] || die 'the clone is not clean'
  docker buildx build --platform linux/amd64 --load -f "$D/src/apps/sync-server/Dockerfile" \
    --label "org.opencontainers.image.version=$V" --label "org.opencontainers.image.revision=$M" \
    -t "sync-release-check:$V" "$D/src" || die 'the server image build failed'
  trap 'docker rm -f sync-release-health >/dev/null 2>&1 || true' EXIT
  docker create --name sync-release-health -e NODE_ENV=development -e SYNC_CONFIG_PATH=/tmp/apps.json "sync-release-check:$V" >/dev/null || die 'cannot create the health container'
  docker cp "$D/src/config/apps.dev.json" sync-release-health:/tmp/apps.json || die 'docker cp of apps.dev.json failed'
  docker start sync-release-health >/dev/null || die 'cannot start the health container'
  for attempt in 1 2 3 4 5 6 7 8 9 10; do
    if HEALTH="$(docker exec sync-release-health node -e "fetch('http://127.0.0.1:8080/health').then(r=>r.text()).then(t=>console.log(t))" 2>/dev/null)"; then break; fi
    sleep 1
  done
  echo "$HEALTH"
  echo "$HEALTH" | grep -q "\"version\":\"$V\"" || die '/health version is not the tag'
  docker inspect -f '{{json .Config.Labels}}' "sync-release-check:$V" || die 'docker inspect failed'
  [ "$(docker inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "sync-release-check:$V")" = "$M" ] || die 'wrong revision label'
  echo "$M" > "$D/checked" || die 'cannot write the check marker'
  echo "step 6 check passed for $M"
)

# 6. The push: the credential helper lists first, then push_image server.
step_6_push_image() (
  require_live
  say 'Note what the credential helper lists now (RELEASING.md step 6, "Before the push block"):'
  credential_helper_lists
  say 'Create the two tokens now, shortest expiry: a GitHub Tokens (classic) token from'
  say 'https://github.com/settings/tokens/new?scopes=write:packages (only write:packages; untick repo),'
  say 'and a Docker Hub personal access token with "Read & Write".'
  confirm 'Noted the list and created both tokens (not pasted anywhere)?' || die 'stopped before the push'
  push_image server
)

# 6. After the push: the lists again, the revocation (mandatory), the builder.
step_6_after_push() (
  require_live
  say 'The credential helper lists after the push (ghcr.io must not be listed; see RELEASING.md step 6 for index.docker.io):'
  credential_helper_lists
  say 'Revoke both registry tokens now (GitHub Tokens (classic); Docker Hub Personal access tokens). Mandatory.'
  confirm 'Revoked both registry tokens and every other token created for this release?' yes || die 'revoke both registry tokens, then run release.sh again'
  state_set step6_revoked confirmed
  state_set step6_token revoked
  if confirm 'Switch the host back to the default builder (docker buildx use default)? Say No if the reader release follows.'; then
    docker buildx use default || die 'docker buildx use default failed'
  fi
)

# Writes the release notes of the server release to $1: the version's
# changelog section at M, the three integrity lines, the image digest.
write_server_notes() {
  local NOTES DIGEST
  NOTES="$(changelog_section "$M" apps/sync-server/CHANGELOG.md "$V")" || die 'cannot read apps/sync-server/CHANGELOG.md at M'
  [ -n "$NOTES" ] || die "apps/sync-server/CHANGELOG.md has no ## $V section at M"
  DIGEST="$(state_get image_digest)"
  [ -n "$DIGEST" ] || DIGEST='sha256:(not pushed in a dry run)'
  {
    printf '%s\n\n**Verify**\n\nnpm `dist.integrity`:\n\n' "$NOTES"
    sed 's/^/- /' "$REL/out/INTEGRITY.txt"
    printf '\nImage `ghcr.io/mosherw/sync-system-server:%s` (and docker.io): `%s`\n' "$V" "$DIGEST"
  } >"$1" || die "cannot write $1"
}

# 7. GitHub release notes and the release, from the tag that is on origin.
step_7_release() (
  require_live
  local H
  release_dir_guard server
  write_server_notes "$REL/notes.md"
  say "--- $REL/notes.md:"
  cat "$REL/notes.md"
  if gh release view "v$V" >/dev/null 2>&1; then
    say "the GitHub release v$V exists already"
    exit 0
  fi
  H="$(host_path "$REL")"
  confirm "Create the GitHub release v$V from the tag with these notes?" || die 'no GitHub release created'
  gh release create "v$V" --verify-tag --title "v$V" --notes-file "$H/notes.md" || die 'gh release create failed'
)

# 8. After the release: first-release settings, the token pages, the folder.
step_8_after_release() (
  require_live
  say 'First release only: set the GHCR package sync-system-server public, and each npm package'"'"'s Publishing access'
  say 'to "Require two-factor authentication or a granular access token with bypass 2FA enabled".'
  confirm 'Checked that the npm Access Tokens page and both registries'"'"' token lists hold nothing from this release?' yes || die 'check the token pages, then run release.sh again'
  remove_release_dir server
  if [ -d "$REL" ]; then
    state_set step8 done
  fi
  say "Release v$V done."
)

# --- dry run (QA) -------------------------------------------------------------

# The same steps without a tag, a token, a login, a push or a publish, on the
# current branch, in a mktemp -d folder removed on exit. Never touches a live
# $HOME/sync-release-* folder (C5).
phase_b_dry_run() {
  local p v BRANCH
  BRANCH="$(git symbolic-ref --quiet --short HEAD)" || die 'HEAD is detached: the dry run needs a branch (it clones it)'
  V="$(pkg_version_at HEAD apps/sync-server)"
  for p in packages/protocol packages/client packages/react; do
    v="$(pkg_version_at HEAD "$p")"
    [ "$v" = "$V" ] || die "$p is at $v, apps/sync-server at $V: the four versions must agree"
  done
  check_version "$V"
  if [ -n "$ARG_VERSION" ]; then
    [ "$ARG_VERSION" = "$V" ] || die "--version differs from the package versions at HEAD ($V)"
  fi
  if [ -n "$(git status --porcelain)" ]; then say "note: uncommitted changes are not in the dry run (it builds $BRANCH at HEAD)"; fi
  PR=''
  M="$(git rev-parse HEAD)" || die 'git rev-parse HEAD failed'
  REF="$BRANCH"
  MODE=dry-run
  SRC_URL="file://$(host_path "$TOP")"
  dry_dir_create
  trap dry_cleanup EXIT
  say "Phase B dry run of $V at $M ($BRANCH), in $REL"
  skip 'step 0 (first release checklist and secret scan)'
  skip "step 1: would tag v$V on the merge commit and push the tag"
  build_container
  skip 'step 3: npm token'
  step_4_dry_run
  step_4_no_container_left
  skip 'step 5: revoke and registry verify'
  step_6_check_image
  skip 'step 6: credential helper lists, registry logins and the push'
  write_server_notes "$REL/notes.md"
  say "--- draft release notes ($REL/notes.md):"
  cat "$REL/notes.md"
  skip "step 7: gh release create v$V"
  skip 'step 8: removing the release folder (the dry-run folder is removed now)'
  say 'Phase B dry run passed.'
}

# Step 4 of the dry run: the same checks before the token, then no token.
step_4_dry_run() (
  local C=sync-release-publish H=''
  export MSYS_NO_PATHCONV=1
  dry_dir_guard
  H="$REL"; if command -v cygpath >/dev/null; then H="$(cygpath -m "$REL")"; fi
  trap 'docker rm -f "$C" >/dev/null 2>&1 || true' EXIT
  publish_checks
  ask_info 'Are these the three lines you kept from step 2?' yes || die 'the integrity lines were not confirmed'
  skip 'step 4: npm token and publish'
)

# --- Node image bump (ADR 0037) ---------------------------------------------

# Step 2 with MODE=image-bump only, into a mktemp -d folder only, at a clean
# HEAD = --commit; --ref must be a branch or tag that resolves to --commit (C6).
image_bump_build() {
  local c=''
  require_live
  require_reviewed_code
  git check-ref-format --allow-onelevel "$ARG_REF" || die '--ref is not a valid ref name'
  if git rev-parse --verify --quiet "refs/heads/$ARG_REF^{commit}" >/dev/null; then
    c="$(git rev-parse --verify --quiet "refs/heads/$ARG_REF^{commit}")" || die 'cannot resolve --ref'
  elif git rev-parse --verify --quiet "refs/tags/$ARG_REF^{commit}" >/dev/null; then
    c="$(git rev-parse --verify --quiet "refs/tags/$ARG_REF^{commit}")" || die 'cannot resolve --ref'
  else
    die '--ref is not a branch or tag here'
  fi
  [ "$c" = "$ARG_COMMIT" ] || die '--ref does not resolve to --commit'
  require_clean_head "$ARG_COMMIT"
  REL="$ARG_DIR"
  IMG="$REL/image"
  dry_dir_guard
  MODE=image-bump
  M="$ARG_COMMIT"
  REF="$ARG_REF"
  build_container
}
