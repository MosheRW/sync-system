#!/usr/bin/env bash
# Shared helpers of release.sh: output and prompts, guards, the state file,
# the step 2 build container and the registry push. Sourced, never run.
#
# Rules (security #200 C1, M4): helpers that only check and stop are brace
# functions `name() { ... }`, so their `die` ends the step that called them.
# Steps and credential functions are subshell functions `name() ( ... )`
# with their own trap and locals. Every check that must stop the release
# ends in `|| die '...'`, so it holds even where errexit is off; and no step,
# guard or credential function is ever called from a condition.

declare -gA STATE=()
STATE_KIND=''

# --- output and prompts -------------------------------------------------------

say() { printf '%s\n' "$*"; }
skip() { printf '[dry run] skipped: %s\n' "$*"; }
die() {
  printf 'release.sh: %s\n' "$*" >&2
  exit 1
}

# The y/N gate before every change. Default No; anything but y/Y (or the exact
# word yes, with $2 = yes) is No. The answer is never printed back. It never
# auto-answers: reached in a dry run, it stops the run (C5).
confirm() {
  local answer=''
  if [ "${DRY_RUN:-1}" != 0 ]; then die 'confirm reached in a dry run'; fi
  if [ "${2:-}" = yes ]; then
    read -r -p "$1 Type yes: " answer || answer=''
    [ "$answer" = yes ] && return 0
    return 1
  fi
  read -r -p "$1 [y/N] " answer || answer=''
  case "$answer" in y | Y) return 0 ;; esac
  return 1
}

# An informational question. Only this one auto-answers in a dry run, and
# says so; $2 is the dry-run answer (yes or no).
ask_info() {
  local answer=''
  if [ "${DRY_RUN:-1}" != 0 ]; then
    printf '[dry run] auto-answered: %s -> %s\n' "$1" "${2:-no}"
    [ "${2:-no}" = yes ] && return 0
    return 1
  fi
  read -r -p "$1 [y/N] " answer || answer=''
  case "$answer" in y | Y) return 0 ;; esac
  return 1
}

# Discard type-ahead right before a token prompt (C12), so text pasted
# earlier is never taken as the token.
flush_input() {
  while IFS= read -r -s -t 0.1 -n 1000 _; do :; done
}

require_tty() {
  [ -t 0 ] || die 'a live release needs a terminal (run it yourself in Git Bash); for QA use --dry-run'
}

# First line of every function that reads a token or changes anything (C5).
require_live() {
  [ "${DRY_RUN:-1}" = 0 ] || die 'not allowed in a dry run'
  require_tty
}

# The release scripts that run are tracked, equal to HEAD and carry no index
# bits, and the tree is clean (C3; release.sh checked the files before
# sourcing them, L10). This catches mistakes, not malicious code.
require_reviewed_code() {
  local f list
  for f in scripts/release/release.sh scripts/release/sh/*.sh; do
    git ls-files --error-unmatch -- "$f" >/dev/null 2>&1 || die "$f is not tracked"
  done
  git diff --quiet HEAD -- scripts/release || die 'scripts/release differs from HEAD: run only the reviewed, committed scripts'
  list="$(git ls-files -v -- scripts/release)" || die 'git ls-files failed'
  if grep -q '^[a-zS]' <<<"$list"; then die 'a file under scripts/release is marked assume-unchanged or skip-worktree'; fi
  [ -z "$(git status --porcelain)" ] || die 'the working tree is not clean (git status --porcelain)'
}

# HEAD is the commit to release and the tree is clean.
require_clean_head() {
  [ "$(git rev-parse HEAD)" = "$1" ] || die "HEAD is not $1: check out the release commit first (git switch --detach $1)"
  [ -z "$(git status --porcelain)" ] || die 'the working tree is not clean (git status --porcelain)'
}

check_version() {
  [[ "${1:-}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && "${1:-}" != *[!0-9.]* ]] || die 'not a version X.Y.Z'
}

# A host path as docker and native Windows programs need it (Git Bash).
host_path() {
  if command -v cygpath >/dev/null; then cygpath -m "$1"; else printf '%s\n' "$1"; fi
}

# The version field of <commit>:<dir>/package.json (empty if none).
pkg_version_at() {
  git show "$1:$2/package.json" | sed -n 's/^  "version": "\([^"]*\)",\{0,1\}$/\1/p' | head -n 1
}

# --- folders ------------------------------------------------------------------

# HOME is an absolute path and not / (C7).
home_guard() {
  case "${HOME:-}" in
    '' | / | //) die 'HOME is empty or /' ;;
    /* | [A-Za-z]:/*) ;;
    *) die 'HOME is not an absolute path' ;;
  esac
}

# $1 must not equal, contain or sit inside the repo top level (C7).
outside_repo_guard() {
  local f t
  [ -n "${TOP:-}" ] || die 'the repo top level is not known'
  f="$(host_path "$1")"
  t="$(host_path "$TOP")"
  f="${f%/}"
  t="${t%/}"
  if command -v cygpath >/dev/null; then
    f="${f,,}"
    t="${t,,}"
  fi
  case "$t/" in "$f/"*) die "$1 is the repo or contains it" ;; esac
  case "$f/" in "$t/"*) die "$1 is inside the repo" ;; esac
}

# The fixed release folder of a live run: $1 server ($HOME/sync-release-$V)
# or reader ($HOME/sync-release-reader-$RV); IMG is its image clone.
release_dir_guard() {
  case "${1:-}" in
    server)
      [[ "${V:-}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die 'set V=X.Y.Z (Phase B setup)'
      [ -n "${REL:-}" ] && [ "${IMG:-}" = "$REL/image" ] || die 'set REL and IMG (Phase B setup)'
      [ "${REL:-}" = "$HOME/sync-release-$V" ] || die 'REL is not the release folder of V (Phase B setup)'
      ;;
    reader)
      [[ "${RV:-}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die 'set RV=X.Y.Z (reader setup)'
      [ -n "${REL:-}" ] && [ "${IMG:-}" = "$REL/image" ] || die 'set REL and IMG (reader setup)'
      [ "${REL:-}" = "$HOME/sync-release-reader-$RV" ] || die 'REL is not the reader release folder of RV (reader setup)'
      ;;
    *) die 'the release folder kind must be server or reader' ;;
  esac
  home_guard
  outside_repo_guard "$REL"
  [ -d "$REL" ] && [ ! -L "$REL" ] && [ ! -L "$IMG" ] || die 'REL is not a folder, or REL or IMG is a symlink (Phase B setup)'
}

# The dry run's own mktemp -d folder, directly under TMPDIR (also the
# image-bump-build folder); IMG is REL/image.
dry_dir_guard() {
  local TD
  [ -n "${REL:-}" ] && [ "${IMG:-}" = "$REL/image" ] || die 'set REL and IMG (Phase B setup)'
  TD="${TMPDIR:-/tmp}"
  [ "$(dirname "$REL")" = "${TD%/}" ] && [[ "$(basename "$REL")" == tmp.* ]] || die 'MODE=dry-run: REL is not a mktemp -d folder (Dry run (QA))'
  [ -d "$REL" ] && [ ! -L "$REL" ] && [ ! -L "$IMG" ] || die 'REL is not a folder, or REL or IMG is a symlink (Phase B setup)'
}

# A new dry-run folder: mktemp -d under TMPDIR, never a live release folder (C5).
dry_dir_create() {
  local TD
  TD="${TMPDIR:-/tmp}"
  REL="$(mktemp -d "${TD%/}/tmp.XXXXXXXXXX")" || die 'mktemp -d failed'
  IMG="$REL/image"
  dry_dir_guard
}

# EXIT trap of a dry run: removes its own mktemp folder only. A subshell, so a
# failed guard leaves the folder and the run's exit status as they are.
dry_cleanup() (
  dry_dir_guard
  rm -rf "$REL"
)

# Step 8 / R6: remove the release folder of this version (the bundle, the
# tarballs, the image clone and the state file), exact path, no glob (C7).
remove_release_dir() {
  require_live
  release_dir_guard "$1"
  if confirm "Remove $REL (bundle, tarballs, image clone and state)?"; then
    rm -rf "$REL"
    say "removed $REL"
  else
    say "kept $REL: remove it by hand after the release"
  fi
}

# --- state file ---------------------------------------------------------------
# $REL/state: LF lines key=value, allow-listed keys, never sourced and never
# holding a secret. Written atomically through mktemp, mode 600 (C7).

# Stops unless key=value is allowed for STATE_KIND.
state_pair_guard() {
  local ok=0
  case "$STATE_KIND:$1" in
    server:kind | reader:kind) [ "$2" = "$STATE_KIND" ] && ok=1 ;;
    *:version) [[ "$2" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] && ok=1 ;;
    server:pr) [[ "$2" =~ ^[1-9][0-9]*$ ]] && ok=1 ;;
    *:commit) [[ "$2" =~ ^[0-9a-f]{40}$ ]] && ok=1 ;;
    server:step[0-8] | server:step6_check | server:step6_push | reader:r[0-6]) [ "$2" = done ] && ok=1 ;;
    server:step5_revoked | server:step6_revoked | reader:r4_revoked) [ "$2" = confirmed ] && ok=1 ;;
    server:step4_token | server:step6_token | reader:r4_token)
      case "$2" in requested | revoked) ok=1 ;; esac
      ;;
    *:image_digest) [[ "$2" =~ ^sha256:[0-9a-f]{64}$ ]] && ok=1 ;;
    *:updated) [[ "$2" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ ]] && ok=1 ;;
  esac
  [ "$ok" = 1 ] || die "state file: key $1 or its value is not allowed (a damaged file: check $REL/state by hand)"
}

# Reads $REL/state into STATE (a missing file is an empty state).
state_load() {
  local f line n=0 key value
  case "$STATE_KIND" in server | reader) ;; *) die 'state: unknown kind' ;; esac
  f="$REL/state"
  STATE=()
  [ ! -L "$REL" ] && [ -d "$REL" ] || die "$REL is not a folder or is a symlink"
  [ ! -L "$f" ] || die "$f is a symlink"
  if [ ! -e "$f" ]; then return 0; fi
  [ -f "$f" ] || die "$f is not a regular file"
  while IFS= read -r line || [ -n "$line" ]; do
    n=$((n + 1))
    [[ "$line" =~ ^([a-z0-9_]+)=([A-Za-z0-9._:@-]*)$ ]] || die "state file line $n is not key=value (a damaged file: check $f by hand)"
    key="${BASH_REMATCH[1]}"
    value="${BASH_REMATCH[2]}"
    state_pair_guard "$key" "$value"
    STATE[$key]="$value"
  done <"$f"
}

# Records key=value: reloads the file, sets the key and the time, writes it
# through a fresh mktemp name in the same folder, then renames it.
state_set() {
  local tmp k now
  state_load
  state_pair_guard "$1" "$2"
  now="$(date -u +%Y-%m-%dT%H:%M:%SZ)" || die 'date failed'
  STATE[$1]="$2"
  STATE[updated]="$now"
  tmp="$(mktemp "$REL/state.XXXXXX")" || die "cannot create a temporary file in $REL"
  chmod 600 "$tmp" || die "chmod 600 $tmp failed"
  for k in "${!STATE[@]}"; do printf '%s=%s\n' "$k" "${STATE[$k]}"; done | LC_ALL=C sort >"$tmp" || die "cannot write $tmp"
  mv -f "$tmp" "$REL/state" || die "cannot replace $REL/state"
}

state_get() { printf '%s' "${STATE[$1]:-}"; }

state_done() { [ "${STATE[$1]:-}" = done ]; }

# A token asked for by an earlier run, whose revocation was never confirmed,
# is revoked before anything else (C4). Anything but yes stops the run and
# leaves the key at requested.
revoke_pending_tokens() {
  local key
  for key in step4_token step6_token r4_token; do
    if [ "${STATE[$key]:-}" = requested ]; then
      say "An earlier run asked for a token ($key) and its revocation was never confirmed."
      say 'Revoke every token created for this release now: npmjs.com Access Tokens; GitHub Tokens (classic); Docker Hub Personal access tokens.'
      confirm 'Revoked every token created for this release, and the token pages list none?' yes || die "not confirmed: $key stays requested; run again after revoking"
      state_set "$key" revoked
    fi
  done
}

# Opens the state of a live run: $1 kind, $2 version, $3 commit, $4 pr (server).
# A new folder gets a new state; an existing one is offered for resume.
state_open() {
  local key done_steps=''
  STATE_KIND="$1"
  state_load
  if [ "${#STATE[@]}" -eq 0 ]; then
    state_set kind "$1"
    state_set version "$2"
    state_set commit "$3"
    if [ -n "${4:-}" ]; then
      state_set pr "$4"
    fi
    return 0
  fi
  [ "${STATE[kind]:-}" = "$1" ] || die "$REL/state is not a $1 state file"
  [ "${STATE[version]:-}" = "$2" ] || die "$REL/state is for another version"
  [ "${STATE[commit]:-}" = "$3" ] || die "$REL/state records commit ${STATE[commit]:-none}, not $3"
  if [ -n "${4:-}" ]; then
    [ "${STATE[pr]:-}" = "$4" ] || die "$REL/state records another PR"
  fi
  revoke_pending_tokens
  for key in step0 step1 step2 step3 step4 step5 step6_check step6_push step6 step7 r0 r1 r2 r3 r4 r5 r6; do
    if state_done "$key"; then done_steps+=" $key"; fi
  done
  say "Found $REL/state; done:${done_steps:- nothing yet}"
  confirm 'Resume at the next step?' || die "not resumed: to start again, remove $REL by hand (Manual recovery)"
}

# The trap reminder of a credential function that stopped after its token
# prompt (C4). Names the token, never its value.
token_reminder() {
  if [ "${PROMPTED:-0}" = 1 ]; then
    case "$1" in
      npm) printf 'release.sh: a token was entered and the step did not finish: revoke sync-system-release-v%s on npmjs.com now (Access Tokens)\n' "${V:-X.Y.Z}" >&2 ;;
      *) printf 'release.sh: a token was entered and the push did not finish: revoke both registry tokens now (GitHub Tokens (classic), Docker Hub Personal access tokens)\n' >&2 ;;
    esac
  fi
}

# What the platform's credential helpers list (registry URLs and user
# names, no secrets), for the before/after comparison of step 6 and R4.
credential_helper_lists() {
  local h found=0
  for h in desktop wincred osxkeychain secretservice pass; do
    if command -v "docker-credential-$h" >/dev/null; then
      found=1
      say "docker-credential-$h list:"
      "docker-credential-$h" list || say "(docker-credential-$h list failed)"
    fi
  done
  [ "$found" = 1 ] || say 'no docker-credential-* helper found on PATH'
  say "Also look at ${DOCKER_CONFIG:-$HOME/.docker}/config.json."
}

# --- the pinned BuildKit builder ----------------------------------------------

# sync-release is one docker-container node, sync-release0, running exactly
# BUILDKIT_IMAGE. $1 = bootstrap before the first token prompt; no argument
# right before the build (it is not started again then). Uses the caller's
# HOST_CFG (the host Docker config, never the temporary login config).
check_release_builder() {
  local NODES RUN
  NODES="$(DOCKER_CONFIG="$HOST_CFG" docker buildx inspect sync-release | tr -d '\r')" || NODES=''
  [ "$(grep -c '^Endpoint:' <<<"$NODES")" = 1 ] && grep -Eq '^Driver: +docker-container$' <<<"$NODES" && grep -Eq '^Name: +sync-release0$' <<<"$NODES" || die 'sync-release is not one docker-container node sync-release0: run docker buildx rm sync-release and create the pinned builder again (step 6)'
  if [ "${1:-}" = bootstrap ]; then
    DOCKER_CONFIG="$HOST_CFG" docker buildx inspect --bootstrap sync-release >/dev/null || die 'cannot start sync-release: run docker buildx rm sync-release and create the pinned builder again (step 6)'
  fi
  RUN="$(DOCKER_CONFIG="$HOST_CFG" docker inspect --type container -f '{{.Config.Image}}' buildx_buildkit_sync-release0 | tr -d '\r')" || RUN=''
  [ "$RUN" = "$BUILDKIT_IMAGE" ] || die "sync-release runs [$RUN], not the pinned BuildKit: run docker buildx rm sync-release and create the pinned builder again (step 6)"
}

# Step 6 / before R3: create the pinned builder when it is missing or runs
# another BuildKit (y/N each), then check it and make it the current one.
ensure_release_builder() (
  require_live
  local HOST_CFG RUN=''
  HOST_CFG="${DOCKER_CONFIG:-$HOME/.docker}"
  if command -v cygpath >/dev/null; then HOST_CFG="$(cygpath -m "$HOST_CFG")"; fi
  if ! docker buildx inspect sync-release >/dev/null 2>&1; then
    confirm "Create the builder sync-release on BuildKit $BUILDKIT_IMAGE (Docker context: $(docker context show))?" || die 'no sync-release builder: create the pinned builder first (step 6)'
    docker buildx create --use --name sync-release --driver docker-container --driver-opt "image=$BUILDKIT_IMAGE" || die 'docker buildx create failed'
  fi
  docker buildx inspect --bootstrap sync-release >/dev/null || die 'cannot start sync-release'
  RUN="$(docker inspect --type container -f '{{.Config.Image}}' buildx_buildkit_sync-release0 | tr -d '\r')" || RUN=''
  if [ "$RUN" != "$BUILDKIT_IMAGE" ]; then
    say "sync-release runs [$RUN], not the pinned $BUILDKIT_IMAGE."
    confirm 'Remove sync-release and create it again on the pinned BuildKit?' || die 'sync-release is not pinned: run docker buildx rm sync-release and create the pinned builder again (step 6)'
    docker buildx rm sync-release || die 'docker buildx rm sync-release failed'
    docker buildx create --use --name sync-release --driver docker-container --driver-opt "image=$BUILDKIT_IMAGE" || die 'docker buildx create failed'
  fi
  check_release_builder bootstrap
  docker buildx use sync-release || die 'docker buildx use sync-release failed'
  say "sync-release runs $BUILDKIT_IMAGE (Docker context: $(docker context show))"
)

# --- step 2: the build container (no credential) ----------------------------

# Builds and checks REF (= commit M) from a git bundle (objects and refs only:
# no remote, no credential), with a Redis sidecar; keeps the three checked
# tarballs and prints their integrity lines (not with MODE=check).
# MODE: release (Phase B), dry-run (QA, the #92 registry comparison), check
# (reader R2: all checks, no npm package packed) or image-bump (ADR 0029/0037).
build_container() (
  export MSYS_NO_PATHCONV=1
  local H
  case "$MODE" in release|dry-run|check|image-bump) ;; *) die 'MODE must be release, dry-run, check or image-bump' ;; esac
  [[ "$M" =~ ^[0-9a-f]{40}$ ]] || die 'set M (step 1)'
  case "$MODE" in
    release)
      [ "$DRY_RUN" = 0 ] || die 'MODE=release in a dry run'
      release_dir_guard server
      ;;
    check)
      if [ "$DRY_RUN" = 0 ]; then
        release_dir_guard reader
      else
        dry_dir_guard
      fi
      ;;
    dry-run | image-bump) dry_dir_guard ;;
  esac
  H="$REL"; if command -v cygpath >/dev/null; then H="$(cygpath -m "$REL")"; fi
  rm -rf "$H/out" "$H/release.bundle"
  git bundle create "$H/release.bundle" "$REF" || die 'git bundle create failed'
  trap 'docker rm -f sync-release-build sync-release-redis >/dev/null 2>&1 || true; docker network rm sync-release-net >/dev/null 2>&1 || true' EXIT
  docker network create sync-release-net >/dev/null || die 'docker network create failed (is an old sync-release-net left? docker network rm sync-release-net)'
  docker run -d --name sync-release-redis --network sync-release-net "$REDIS_IMAGE" \
    redis-server --requirepass ci-only-redis-password --save '' --appendonly no --maxmemory-policy noeviction >/dev/null || die 'cannot start the Redis sidecar'
  docker create --name sync-release-build --network sync-release-net -w / \
    -e CI=true -e SYNC_TEST_REDIS_URL=redis://:ci-only-redis-password@sync-release-redis:6379 \
    -e REF="$REF" -e SHA="$M" -e MODE="$MODE" "$NODE_IMAGE" bash -c '
      set -euo pipefail
      git clone --quiet --branch "$REF" /release.bundle /src
      cd /src
      test "$(git rev-parse HEAD)" = "$SHA"
      test -z "$(git status --porcelain)"
      corepack enable
      export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
      pnpm install --frozen-lockfile
      pnpm audit --audit-level=high
      pnpm lint
      pnpm typecheck
      pnpm test
      pnpm build
      pnpm smoke
      if [ "$MODE" = check ]; then
        echo "MODE=check: checks passed, no npm package packed"
      elif [ "$MODE" = dry-run ]; then
        pnpm release:dry-run
        mkdir /out && cp .release-out/* /out/
        cat /out/INTEGRITY.txt
      else
        pnpm pack:check --out /out
        cat /out/INTEGRITY.txt
      fi' >/dev/null || die 'cannot create the build container'
  docker cp "$H/release.bundle" sync-release-build:/release.bundle || die 'docker cp of the bundle failed'
  docker start -a sync-release-build || die "the build container failed (MODE=$MODE): stop, nothing is released"
  if [ "$MODE" = check ]; then
    echo '--- MODE=check: nothing to keep'
  else
    docker cp sync-release-build:/out "$H/out" || die 'docker cp of /out failed'
    echo '--- keep these three lines (paste them into the release notes draft):'
    cat "$H/out/INTEGRITY.txt" || die 'no INTEGRITY.txt in the output'
  fi
)

# --- step 6 / R4: the registry push -------------------------------------------

# The one function that logs in to the registries and pushes: $1 server
# (step 6) or reader (R4). Image names, Dockerfile, tags and folders are
# fixed per branch (C8). Requires the check marker IMG/checked = the commit
# before the first token prompt; the logins go only to a temporary
# DOCKER_CONFIG that the trap removes; one --push, on the pinned builder.
push_image() (
  require_live
  unset T S
  local T='' S='' MAJOR='' MINOR='' COMMIT='' VERSION='' TOKEN_KEY='' DOCKERFILE='' D='' HOST_CFG='' HOST_CTX='' BX='' CFG='' OUT='' DIGEST='' d='' ref=''
  local -a TAGS=() REFS=()
  export MSYS_NO_PATHCONV=1
  case "${1:-}" in
    server)
      [[ "$M" =~ ^[0-9a-f]{40}$ ]] || die 'set M (step 1)'
      [[ "$V" =~ ^([0-9]+)\.([0-9]+)\.[0-9]+$ ]] || die 'set V=X.Y.Z'
      MAJOR="${BASH_REMATCH[1]}"; MINOR="${BASH_REMATCH[2]}"
      release_dir_guard server
      COMMIT="$M"; VERSION="$V"; TOKEN_KEY=step6_token
      DOCKERFILE=apps/sync-server/Dockerfile
      TAGS=(-t "ghcr.io/mosherw/sync-system-server:$V" -t "ghcr.io/mosherw/sync-system-server:$MAJOR.$MINOR"
        -t "ghcr.io/mosherw/sync-system-server:$MAJOR" -t ghcr.io/mosherw/sync-system-server:latest
        -t "docker.io/moshewin/sync-system-server:$V" -t "docker.io/moshewin/sync-system-server:$MAJOR.$MINOR"
        -t "docker.io/moshewin/sync-system-server:$MAJOR" -t docker.io/moshewin/sync-system-server:latest)
      REFS=("ghcr.io/mosherw/sync-system-server:$V" "docker.io/moshewin/sync-system-server:$V")
      ;;
    reader)
      [[ "$RM" =~ ^[0-9a-f]{40}$ ]] || die 'set RM (R1)'
      [[ "$RV" =~ ^([0-9]+)\.([0-9]+)\.[0-9]+$ ]] || die 'set RV=X.Y.Z'
      MAJOR="${BASH_REMATCH[1]}"; MINOR="${BASH_REMATCH[2]}"
      release_dir_guard reader
      COMMIT="$RM"; VERSION="$RV"; TOKEN_KEY=r4_token
      DOCKERFILE=apps/reader/Dockerfile
      TAGS=(-t "ghcr.io/mosherw/sync-system-reader:$RV" -t "ghcr.io/mosherw/sync-system-reader:$MAJOR.$MINOR"
        -t "ghcr.io/mosherw/sync-system-reader:$MAJOR" -t ghcr.io/mosherw/sync-system-reader:latest
        -t "docker.io/moshewin/sync-system-reader:$RV" -t "docker.io/moshewin/sync-system-reader:$MAJOR.$MINOR"
        -t "docker.io/moshewin/sync-system-reader:$MAJOR" -t docker.io/moshewin/sync-system-reader:latest)
      REFS=("ghcr.io/mosherw/sync-system-reader:$RV" "docker.io/moshewin/sync-system-reader:$RV")
      ;;
    *) die 'push_image needs server or reader' ;;
  esac
  D="$IMG"; if command -v cygpath >/dev/null; then D="$(cygpath -m "$IMG")"; fi
  [ -f "$D/checked" ] && [ "$(tail -n 1 "$D/checked")" = "$COMMIT" ] || die 'the image check has not passed for this commit: run the check step first'
  [ "$(git -C "$D/src" rev-parse HEAD)" = "$COMMIT" ] || die 'the clone is not the release commit: run the check block again'
  [ -z "$(git -C "$D/src" status --porcelain --ignored)" ] || die 'the clone is not clean: run the check block again'
  # buildx keeps its builders in the host config; the logins go only to the temporary one
  HOST_CFG="${DOCKER_CONFIG:-$HOME/.docker}"; if command -v cygpath >/dev/null; then HOST_CFG="$(cygpath -m "$HOST_CFG")"; fi
  BX="${BUILDX_CONFIG:-$HOST_CFG/buildx}"; if command -v cygpath >/dev/null; then BX="$(cygpath -m "$BX")"; fi
  export BUILDX_CONFIG="$BX"
  # the context the user chose, read from the host config: the temporary one names only "default" (#201 S1)
  HOST_CTX="$(docker context show)" || die 'docker context show failed'
  CFG="$(mktemp -d)" || die 'mktemp -d failed'; if command -v cygpath >/dev/null; then CFG="$(cygpath -m "$CFG")"; fi
  export DOCKER_CONFIG="$CFG"
  PROMPTED=0
  trap 'unset T; docker logout ghcr.io >/dev/null 2>&1 || true; docker logout docker.io >/dev/null 2>&1 || true; rm -rf "$DOCKER_CONFIG"; token_reminder registry' EXIT
  # the builder's docker context: names and endpoints only, no credentials or TLS keys
  if [ -d "$HOST_CFG/contexts/meta" ]; then
    mkdir -p "$CFG/contexts" && cp -R "$HOST_CFG/contexts/meta" "$CFG/contexts/" || die 'cannot copy the Docker context metadata'
  fi
  docker buildx inspect sync-release || die 'no sync-release builder: create the pinned builder first'
  check_release_builder bootstrap
  confirm "Push ${REFS[0]} and ${REFS[1]} (plus the X.Y, X and latest tags) from $COMMIT on the Docker context $HOST_CTX. Ask for the GHCR token now?" || die 'stopped before the registry tokens'
  state_set "$TOKEN_KEY" requested
  flush_input
  PROMPTED=1
  read -rs -p 'GHCR classic token (write:packages), paste the token now: ' T; echo
  case "$T" in ghp_*) ;; *) die 'not a classic GitHub token (ghp_...): GHCR needs a classic token with write:packages' ;; esac
  # the token's scopes, asked with the token on stdin (never in a process argument)
  S="$(printf 'Authorization: token %s\n' "$T" | curl -q -fsS -D - -H @- https://api.github.com/user | tr -d '\r' | tr '[:upper:]' '[:lower:]' | sed -n 's/^x-oauth-scopes://p' | tr ', ' '\n\n' | sed '/^$/d' | sort | tr '\n' ' ')" || die 'cannot check the GHCR token scopes: stop'
  case "$S" in 'write:packages '|'read:packages write:packages ') ;; *) die "the GHCR token has the scopes [$S], not only write:packages (and read:packages): revoke it" ;; esac
  printf '%s' "$T" | docker login ghcr.io -u mosherw --password-stdin || die 'docker login ghcr.io failed'
  unset T
  say "Docker context: $HOST_CTX"
  flush_input
  read -rs -p 'Docker Hub token, paste the token now: ' T; echo
  [ -n "$T" ] || die 'no token'
  printf '%s' "$T" | docker login docker.io -u moshewin --password-stdin || die 'docker login docker.io failed'
  unset T
  # the logins reach BuildKit only with the build: check the builder again right before it
  check_release_builder
  docker buildx build --builder sync-release --platform linux/amd64,linux/arm64 --push \
    -f "$D/src/$DOCKERFILE" \
    --label "org.opencontainers.image.version=$VERSION" --label "org.opencontainers.image.revision=$COMMIT" \
    "${TAGS[@]}" "$D/src" || die 'the push failed: check what reached the registries'
  for ref in "${REFS[@]}"; do
    OUT="$(docker buildx imagetools inspect "$ref")" || die "cannot inspect $ref"
    printf '%s\n' "$OUT"
    d="$(sed -n 's/^Digest: *//p' <<<"$OUT" | head -n 1 | tr -d '\r')"
    [[ "$d" =~ ^sha256:[0-9a-f]{64}$ ]] || die "no manifest-list digest for $ref"
    [ -z "$DIGEST" ] || [ "$DIGEST" = "$d" ] || die 'the two registries show different digests'
    DIGEST="$d"
  done
  state_set image_digest "$DIGEST"
  say "manifest-list digest: $DIGEST (recorded for the release notes)"
  PROMPTED=0
)

# --- release notes ------------------------------------------------------------

# The `## <version>` section of a changelog at a commit: $1 commit, $2 path,
# $3 version. awk reads to the end (an early exit could fail git show with
# SIGPIPE under pipefail).
changelog_section() {
  git show "$1:$2" | awk -v want="## $3" '
    $0 == want && !seen { on = 1; seen = 1; next }
    on && /^## / { on = 0 }
    on { print }'
}
