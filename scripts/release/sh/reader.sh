#!/usr/bin/env bash
# The reader image release of RELEASING.md (R0-R6, ADR 0023) and its dry run.
# Sourced by release.sh, never run.

# The issues that block a reader release; edit by PR (empty: none).
READER_BLOCKERS=""

# --- live run -----------------------------------------------------------------

reader_main() {
  if [ "$DRY_RUN" = 1 ]; then
    reader_dry_run
    return 0
  fi
  require_live
  RV="$ARG_VERSION"
  check_version "$RV"
  ACCEPT_UNFIXED="${ARG_ACCEPT//,/ }"
  REF="reader-v$RV"
  MODE=check
  SRC_URL='https://github.com/MosheRW/sync-system.git'
  require_reviewed_code
  git fetch origin || die 'git fetch origin failed'
  if [ -n "$ARG_COMMIT" ]; then
    RM="$ARG_COMMIT"
  else
    RM="$(git rev-parse origin/main)" || die 'cannot read origin/main'
  fi
  [[ "$RM" =~ ^[0-9a-f]{40}$ ]] || die 'RM is not a full commit id'
  git merge-base --is-ancestor "$RM" origin/main || die 'RM is not on origin/main'
  reader_version_guard "$RM"
  require_clean_head "$RM"
  # the reader's own release folder, outside the repo (Gate 1 decision 4, C7)
  REL="$HOME/sync-release-reader-$RV"
  IMG="$REL/image"
  home_guard
  outside_repo_guard "$REL"
  [ ! -L "$REL" ] || die "$REL is a symlink"
  mkdir -p "$REL" || die "cannot create $REL"
  chmod 700 "$REL" || die "chmod 700 $REL failed"
  release_dir_guard reader
  state_open reader "$RV" "$RM"
  reader_steps
}

# The reader version files at commit $1 carry RV, and the reader is private.
reader_version_guard() {
  git show "$1:apps/reader/package.json" | grep -q "\"version\": \"$RV\"" || die "the reader is not $RV at $1"
  git show "$1:apps/reader/package.json" | grep -q '"private": true' || die "the reader is not private at $1"
  git show "$1:apps/reader/src/config/version.ts" | grep -qF "READER_VERSION = '$RV';" || die "READER_VERSION is not $RV at $1"
  git show "$1:apps/reader/CHANGELOG.md" | grep -qx "## $RV" || die "apps/reader/CHANGELOG.md has no ## $RV at $1"
}

# The dispatcher: each step is a plain statement, recorded on the next line (C1).
reader_steps() {
  if ! state_done r0; then
    r0_first_release
    state_set r0 done
  fi
  if ! state_done r1; then
    r1_tag
    state_set r1 done
  fi
  if ! state_done r2; then
    r2_checks
    state_set r2 done
  fi
  if ! state_done r3; then
    ensure_release_builder
    r3_check_image
    state_set r3 done
  fi
  if ! state_done r4; then
    r4_push_image
    state_set r4 done
  fi
  if ! state_done r5; then
    r5_release
    state_set r5 done
  fi
  r6_anonymous_pull
  r6_after_release
}

# R0. First reader release only.
r0_first_release() (
  require_live
  if ! confirm 'Is this the first reader release?'; then
    say 'R0: not the first reader release, skipped'
    exit 0
  fi
  confirm 'Done: the public Docker Hub repository moshewin/sync-system-reader exists (never under mosherw)?' || die 'R0 not done: create moshewin/sync-system-reader on Docker Hub'
  say 'The GHCR package sync-system-reader is created private by the first push; R6 makes it public.'
)

# R1. Tag on the host: RM carries the reader version and every blocker is
# fixed in RM; then the tag reader-vRV on RM, and only that tag is pushed.
r1_tag() (
  require_live
  local BLOCKERS="$READER_BLOCKERS" n S PRS p MC
  [[ "$RV" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die 'set RV=X.Y.Z'
  git fetch origin || die 'git fetch origin failed'
  [[ "$RM" =~ ^[0-9a-f]{40}$ ]] || die 'RM is not a full commit id'
  git merge-base --is-ancestor "$RM" origin/main || die 'RM is not on origin/main'
  reader_version_guard "$RM"
  [ "$RM" = "$(state_get commit)" ] || die 'RM is not the state commit'
  for n in $BLOCKERS; do
    S="$(gh issue view "$n" --json state,stateReason --jq '.state + " " + (.stateReason // "")')" || die "gh issue view $n failed"
    echo "#$n: $S"
    [ "${S%% *}" = CLOSED ] || die "#$n is open: the reader is not released yet"
    if [ "$S" != 'CLOSED COMPLETED' ]; then
      case " ${ACCEPT_UNFIXED:-} " in
        *" $n "*) echo "#$n accepted without a fix (--accept-unfixed)"; continue ;;
        *) die "#$n was not closed as completed; pass --accept-unfixed $n only if the release does not need it" ;;
      esac
    fi
    PRS="$(gh issue view "$n" --json closedByPullRequestsReferences --jq '.closedByPullRequestsReferences[].url')" || die "gh issue view $n failed"
    if [ -z "$PRS" ]; then
      echo "#$n was closed without a pull request: check by hand that its fix is in $RM"
      confirm "Is the fix for #$n in $RM?" yes || die 'not confirmed'
    fi
    for p in $PRS; do
      MC="$(gh pr view "$p" --json mergeCommit --jq '.mergeCommit.oid // ""')" || die "gh pr view $p failed"
      [[ "$MC" =~ ^[0-9a-f]{40}$ ]] || die "$p (closes #$n) is not merged"
      git merge-base --is-ancestor "$MC" "$RM" || die "$p (closes #$n) is not in $RM"
      echo "#$n: $p merged as $MC, which is in RM"
    done
  done
  require_clean_head "$RM"
  tag_and_push "reader-v$RV" "$RM"
  say "RM=$RM"
)

# R2. Step 2's build container with MODE=check on the reader tag (no credential).
r2_checks() (
  MODE=check
  REF="reader-v$RV"
  M="$RM"
  build_container
)

# R3. Check the image (no credential): a fresh clone of REF, a linux/amd64
# build, the running container's /health, user, source maps and labels, then
# a linux/arm64 build. Only then IMG/checked = RM, which R4 requires.
r3_check_image() (
  export MSYS_NO_PATHCONV=1
  local D H='' attempt
  [[ "$RV" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die 'set RV=X.Y.Z'
  [[ "$RM" =~ ^[0-9a-f]{40}$ ]] || die 'set RM (R1)'
  if [ "$DRY_RUN" = 1 ]; then
    dry_dir_guard
  else
    release_dir_guard reader
  fi
  D="$IMG"; if command -v cygpath >/dev/null; then D="$(cygpath -m "$IMG")"; fi
  rm -rf "$D/src" "$D/checked"
  mkdir -p "$D" || die "cannot create $D"
  git clone --quiet --branch "$REF" --depth 1 "$SRC_URL" "$D/src" || die 'git clone of the reader ref failed'
  [ "$(git -C "$D/src" rev-parse HEAD)" = "$RM" ] || die 'the clone is not the reader commit'
  [ -z "$(git -C "$D/src" status --porcelain --ignored)" ] || die 'the clone is not clean'
  docker buildx build --platform linux/amd64 --load -f "$D/src/apps/reader/Dockerfile" \
    --label "org.opencontainers.image.version=$RV" --label "org.opencontainers.image.revision=$RM" \
    -t "sync-reader-check:$RV" "$D/src" || die 'the reader image build failed'
  trap 'docker rm -f sync-reader-health >/dev/null 2>&1 || true' EXIT
  docker run -d --name sync-reader-health "sync-reader-check:$RV" >/dev/null || die 'cannot start the reader check container'
  for attempt in 1 2 3 4 5 6 7 8 9 10; do
    if H="$(docker exec sync-reader-health node -e "fetch('http://127.0.0.1:8080/health').then(r=>r.text()).then(t=>console.log(t))" 2>/dev/null)"; then break; fi
    sleep 1
  done
  echo "$H"
  echo "$H" | grep -qx "{\"status\":\"ok\",\"version\":\"$RV\"}" || die '/health version is not the tag'
  [ "$(docker exec sync-reader-health id -u)" != 0 ] || die 'the image runs as root'
  [ -z "$(docker exec sync-reader-health find /app/dist /app/dist-server -name '*.map')" ] || die 'the image has source maps'
  docker inspect -f '{{json .Config.Labels}}' "sync-reader-check:$RV" || die 'docker inspect failed'
  [ "$(docker inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "sync-reader-check:$RV")" = "$RM" ] || die 'wrong revision label'
  docker buildx build --platform linux/arm64 -f "$D/src/apps/reader/Dockerfile" "$D/src" || die 'the linux/arm64 build failed'
  echo "$RM" > "$D/checked" || die 'cannot write the check marker'
  echo "R3 passed for $RM"
)

# R4. The push (push_image reader), then the revocation of both tokens.
r4_push_image() (
  require_live
  say 'Note what the credential helper lists now:'
  credential_helper_lists
  say 'Create the two tokens now, shortest expiry: a GitHub classic token from'
  say 'https://github.com/settings/tokens/new?scopes=write:packages (only write:packages; untick repo),'
  say 'and a Docker Hub personal access token with "Read & Write" (account-wide: revoke it after the push).'
  confirm 'Noted the list and created both tokens (not pasted anywhere)?' || die 'stopped before the push'
  push_image reader
  say 'The credential helper lists after the push (no ghcr.io or new entry may stay; see step 6 in RELEASING.md):'
  credential_helper_lists
  confirm 'Revoked both registry tokens and every other token created for this release?' yes || die 'revoke both registry tokens, then run release.sh again'
  state_set r4_revoked confirmed
  state_set r4_token revoked
)

# Writes the reader release notes to $1: the ## RV section at RM and the digest.
write_reader_notes() {
  local NOTES DIGEST
  NOTES="$(changelog_section "$RM" apps/reader/CHANGELOG.md "$RV")" || die 'cannot read apps/reader/CHANGELOG.md at RM'
  [ -n "$NOTES" ] || die "apps/reader/CHANGELOG.md has no ## $RV section at RM"
  DIGEST="$(state_get image_digest)"
  [ -n "$DIGEST" ] || DIGEST='sha256:(not pushed in a dry run)'
  {
    printf '%s\n\n' "$NOTES"
    printf 'Image `ghcr.io/mosherw/sync-system-reader:%s` (and docker.io): `%s`\n' "$RV" "$DIGEST"
  } >"$1" || die "cannot write $1"
}

# R5. GitHub release from the tag on origin, never marked Latest.
r5_release() (
  require_live
  local H
  release_dir_guard reader
  write_reader_notes "$REL/notes.md"
  say "--- $REL/notes.md:"
  cat "$REL/notes.md"
  if gh release view "reader-v$RV" >/dev/null 2>&1; then
    say "the GitHub release reader-v$RV exists already"
    exit 0
  fi
  H="$(host_path "$REL")"
  confirm "Create the GitHub release reader-v$RV (not Latest) with these notes?" || die 'no GitHub release created'
  gh release create "reader-v$RV" --verify-tag --latest=false --title "Reader $RV" --notes-file "$H/notes.md" || die 'gh release create failed'
)

# R6. Pull by tag anonymously from both registries; the digests equal R4's.
r6_anonymous_pull() (
  export MSYS_NO_PATHCONV=1
  local CFG ref got want
  want="$(state_get image_digest)"
  [[ "$want" =~ ^sha256:[0-9a-f]{64}$ ]] || die 'no image digest recorded by R4'
  CFG="$(mktemp -d)" || die 'mktemp -d failed'; if command -v cygpath >/dev/null; then CFG="$(cygpath -m "$CFG")"; fi
  export DOCKER_CONFIG="$CFG"
  trap 'rm -rf "$DOCKER_CONFIG"' EXIT
  for ref in "ghcr.io/mosherw/sync-system-reader:$RV" "docker.io/moshewin/sync-system-reader:$RV"; do
    docker pull --quiet "$ref" >/dev/null || die "anonymous pull of $ref failed (is the package public? R6)"
    got="$(docker buildx imagetools inspect "$ref" --format '{{json .Manifest.Digest}}' | tr -d '"\r')" || die "cannot inspect $ref"
    echo "$ref $got"
    [ "$got" = "$want" ] || die "$ref has $got, not R4's $want"
  done
)

# R6. After the reader release: public package, tokens, folder, builder.
r6_after_release() (
  require_live
  if confirm 'Was this the first reader release?'; then
    confirm 'Set the GHCR package sync-system-reader public (GitHub, Packages, Package settings). Done?' || die 'set the GHCR package public, then run release.sh again'
  fi
  confirm 'Both registry tokens revoked, and no ghcr.io or index.docker.io login left in the credential helper or ~/.docker/config.json?' yes || die 'revoke the tokens and remove the logins, then run release.sh again'
  remove_release_dir reader
  if [ -d "$REL" ]; then
    state_set r6 done
  fi
  if confirm 'Switch the host back to the default builder (docker buildx use default)?'; then
    docker buildx use default || die 'docker buildx use default failed'
  fi
  say "Reader release reader-v$RV done."
)

# --- dry run (QA) -------------------------------------------------------------

# R1's version-file checks, R2 with MODE=check, R3 from the local clone, the
# mounted-folder smoke; never a tag, a token, a login or a push. In a mktemp -d
# folder removed on exit; never a live $HOME/sync-release-reader-* folder (C5).
reader_dry_run() {
  local BRANCH
  BRANCH="$(git symbolic-ref --quiet --short HEAD)" || die 'HEAD is detached: the dry run needs a branch (it clones it)'
  RV="$(pkg_version_at HEAD apps/reader)"
  check_version "$RV"
  if [ -n "$ARG_VERSION" ]; then
    [ "$ARG_VERSION" = "$RV" ] || die "--version differs from apps/reader/package.json at HEAD ($RV)"
  fi
  if [ -n "$(git status --porcelain)" ]; then say "note: uncommitted changes are not in the dry run (it builds $BRANCH at HEAD)"; fi
  RM="$(git rev-parse HEAD)" || die 'git rev-parse HEAD failed'
  M="$RM"
  REF="$BRANCH"
  MODE=check
  SRC_URL="file://$(host_path "$TOP")"
  dry_dir_create
  trap dry_cleanup EXIT
  say "Reader dry run of $RV at $RM ($BRANCH), in $REL"
  skip 'R0 (first reader release)'
  reader_version_guard "$RM"
  skip "R1: the blocker issues (${READER_BLOCKERS:-none}) and the tag reader-v$RV"
  build_container
  r3_check_image
  skip 'R4: registry logins and the push'
  write_reader_notes "$REL/notes.md"
  say "--- draft release notes ($REL/notes.md):"
  cat "$REL/notes.md"
  skip "R5: gh release create reader-v$RV"
  skip 'R6: anonymous pulls and removing the release folder'
  # against the image R3 just built and checked; the smoke sets MSYS_NO_PATHCONV
  # itself for docker, and its curl output paths need Git Bash's conversion
  env -u MSYS_NO_PATHCONV IMAGE="sync-reader-check:$RV" bash apps/reader/tools/smoke/mounted-resources.sh || die 'the mounted-folder smoke failed (#177)'
  say 'Reader dry run passed.'
}
