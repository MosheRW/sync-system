#!/usr/bin/env bash
# release.sh: the maintainer's interactive release (RELEASING.md, "Running
# the script"). bash only (Git Bash on Windows), never with -x.
#
#   bash scripts/release/release.sh phase-a [--dry-run]
#   bash scripts/release/release.sh phase-b --version X.Y.Z [--pr N] [--dry-run]
#   bash scripts/release/release.sh reader --version X.Y.Z [--commit <40 hex>] [--accept-unfixed N[,N...]] [--dry-run]
#   bash scripts/release/release.sh image-bump-build --ref <ref> --commit <40 hex> --dir <mktemp -d folder>
#   bash scripts/release/release.sh --help
#
# Order of the lines below (security #200 L8): the bash version, xtrace,
# then what the environment brought in is detected before anything else
# runs; the refuse-or-warn decision follows the argument parsing.

if [[ -z "${BASH_VERSINFO[0]:-}" ]] || ((BASH_VERSINFO[0] < 4 || (BASH_VERSINFO[0] == 4 && BASH_VERSINFO[1] < 4))); then
  echo 'release.sh: needs bash 4.4 or newer (Git Bash on Windows)' >&2
  exit 1
fi
if [[ $- == *x* ]]; then
  echo 'release.sh: never run with -x (it would print tokens)' >&2
  exit 1
fi

# C10 detection: stored now, decided after the arguments (live runs refuse,
# dry runs warn). A deliberately hostile shell (one that overrides declare
# itself, or BASH_ENV, which runs before line 1) is out of reach; RELEASING.md
# "Residual risk" says so.
release_env_issues=''
[[ -z "$(declare -F)" ]] || release_env_issues+=$'\n  shell functions imported from the environment (BASH_FUNC_*)'
[[ -z "$(trap -p DEBUG ERR RETURN)" ]] || release_env_issues+=$'\n  an inherited DEBUG, ERR or RETURN trap'
[[ -z "${BASH_ENV:-}" && -z "${ENV:-}" ]] || release_env_issues+=$'\n  BASH_ENV or ENV is set'
[[ $- != *T* && $- != *E* ]] || release_env_issues+=$'\n  functrace or errtrace is on (SHELLOPTS)'
for release_name in GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_COMMON_DIR GIT_CONFIG_COUNT GIT_CONFIG_PARAMETERS DOCKER_HOST DOCKER_CONTEXT GH_REPO GH_HOST BUILDX_BUILDER; do
  [[ -z "${!release_name+set}" ]] || release_env_issues+=$'\n  '"$release_name is set"
done

set -euo pipefail
shopt -s inherit_errexit
umask 077
IFS=$' \t\n'
unset CDPATH
export LC_ALL=C
export MSYS_NO_PATHCONV=1

# Every global the scripts read or set (security #200 C2, L9): nothing
# inherited from the shell can change what a step does.
unset V PR M REL IMG REF MODE SRC_URL RV RM ACCEPT_UNFIXED NPM_TOKEN T SAME S OK \
  DRY_RUN PROMPTED SCRIPT_DIR TOP SUBCOMMAND ARG_VERSION ARG_PR ARG_COMMIT ARG_REF ARG_DIR ARG_ACCEPT \
  STATE STATE_KIND PHASE_A_FILES PHASE_A_RELEASE_FILES READER_BLOCKERS NODE_IMAGE REDIS_IMAGE GITLEAKS_IMAGE BUILDKIT_IMAGE \
  H C D CFG HOST_CFG HOST_CTX BX MAJOR MINOR COMMIT VERSION TOKEN_KEY DOCKERFILE TAGS REFS OUT DIGEST HEALTH \
  EXPECTED LEFT BLOCKERS PRS MC TD BRANCH DEFAULT NEWV STATUS CHANGESETS NOTES TAG HAVE REMOTE NODES RUN TAGGED

usage() {
  cat <<'EOF'
Usage (from the repo root, in bash; Git Bash on Windows):
  bash scripts/release/release.sh phase-a [--dry-run]
  bash scripts/release/release.sh phase-b --version X.Y.Z [--pr N] [--dry-run]
  bash scripts/release/release.sh reader --version X.Y.Z [--commit <40 hex>] [--accept-unfixed N[,N...]] [--dry-run]
  bash scripts/release/release.sh image-bump-build --ref <ref> --commit <40 hex> --dir <mktemp -d folder>

A live run needs a terminal and asks y/N before every change; tokens are read
only at their prompt. --dry-run needs no credential and changes nothing.
See RELEASING.md, "Running the script".
EOF
}
# Values are never printed back: a token pasted as an argument must not reach the screen.
usage_error() {
  echo "release.sh: $1 (see --help)" >&2
  exit 2
}

SUBCOMMAND="${1:-}"
case "$SUBCOMMAND" in
  -h | --help)
    usage
    exit 0
    ;;
  phase-a | phase-b | reader | image-bump-build) shift ;;
  '') usage_error 'no subcommand' ;;
  *) usage_error 'unknown subcommand' ;;
esac
DRY_RUN=0
ARG_VERSION='' ARG_PR='' ARG_COMMIT='' ARG_REF='' ARG_DIR='' ARG_ACCEPT=''
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --version | --pr | --commit | --ref | --dir | --accept-unfixed)
      [[ $# -ge 2 ]] || usage_error "$1 needs a value"
      case "$1" in
        --version) ARG_VERSION="$2" ;;
        --pr) ARG_PR="$2" ;;
        --commit) ARG_COMMIT="$2" ;;
        --ref) ARG_REF="$2" ;;
        --dir) ARG_DIR="$2" ;;
        --accept-unfixed) ARG_ACCEPT="$2" ;;
      esac
      shift
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    *) usage_error 'unknown option' ;;
  esac
  shift
done
# no value may hold a line break (bash =~ can match before a trailing newline)
[[ "$ARG_VERSION$ARG_PR$ARG_COMMIT$ARG_REF$ARG_DIR$ARG_ACCEPT" != *[$'\n\r']* ]] || usage_error 'an argument holds a line break'
[[ -z "$ARG_VERSION" || "$ARG_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || usage_error '--version must be X.Y.Z'
[[ -z "$ARG_PR" || "$ARG_PR" =~ ^[1-9][0-9]*$ ]] || usage_error '--pr must be a pull request number'
[[ -z "$ARG_COMMIT" || "$ARG_COMMIT" =~ ^[0-9a-f]{40}$ ]] || usage_error '--commit must be a full 40-hex commit id'
[[ -z "$ARG_ACCEPT" || "$ARG_ACCEPT" =~ ^[1-9][0-9]*(,[1-9][0-9]*)*$ ]] || usage_error '--accept-unfixed must be N or N,N,...'
# --ref (C6): a branch or tag name, never an option; git check-ref-format and the commit are checked later
if [[ -n "$ARG_REF" ]]; then
  [[ "$ARG_REF" =~ ^[A-Za-z0-9._/-]+$ && "$ARG_REF" != -* && "$ARG_REF" != .* && "$ARG_REF" != *..* && "$ARG_REF" != */.* &&
    "$ARG_REF" != */ && "$ARG_REF" != *. && "$ARG_REF" != *//* && "$ARG_REF" != *.lock ]] || usage_error '--ref must be a branch or tag name'
fi
case "$SUBCOMMAND" in
  phase-a)
    [[ -z "$ARG_VERSION$ARG_PR$ARG_COMMIT$ARG_REF$ARG_DIR$ARG_ACCEPT" ]] || usage_error 'phase-a takes only --dry-run'
    ;;
  phase-b)
    [[ -z "$ARG_COMMIT$ARG_REF$ARG_DIR$ARG_ACCEPT" ]] || usage_error 'phase-b takes --version, --pr and --dry-run'
    [[ "$DRY_RUN" = 1 || -n "$ARG_VERSION" ]] || usage_error 'phase-b needs --version X.Y.Z'
    ;;
  reader)
    [[ -z "$ARG_PR$ARG_REF$ARG_DIR" ]] || usage_error 'reader takes --version, --commit, --accept-unfixed and --dry-run'
    [[ "$DRY_RUN" = 1 || -n "$ARG_VERSION" ]] || usage_error 'reader needs --version X.Y.Z'
    ;;
  image-bump-build)
    [[ "$DRY_RUN" = 0 ]] || usage_error 'image-bump-build has no dry run'
    [[ -z "$ARG_VERSION$ARG_PR$ARG_ACCEPT" ]] || usage_error 'image-bump-build takes --ref, --commit and --dir'
    [[ -n "$ARG_REF" && -n "$ARG_COMMIT" && -n "$ARG_DIR" ]] || usage_error 'image-bump-build needs --ref, --commit and --dir'
    ;;
esac
readonly DRY_RUN SUBCOMMAND ARG_VERSION ARG_PR ARG_COMMIT ARG_REF ARG_DIR ARG_ACCEPT

# C10 / L11 decision: a live run refuses what the shell brought in; a dry run
# holds no credential and only warns.
if [[ -n "$release_env_issues" ]]; then
  if [[ "$DRY_RUN" = 0 ]]; then
    echo "release.sh: refusing a live run in this shell:$release_env_issues" >&2
    echo 'release.sh: start a fresh Git Bash (no exported functions, no BASH_ENV, no GIT_* or DOCKER_HOST/DOCKER_CONTEXT overrides)' >&2
    exit 1
  fi
  echo "release.sh: warning, the shell brought in (the dry run goes on):$release_env_issues" >&2
fi

# ADR 0036: a live run needs a terminal on stdin; a dry run runs either way.
if [[ "$DRY_RUN" = 0 && ! -t 0 ]]; then
  echo 'release.sh: a live release needs a terminal (run it yourself in Git Bash); for QA use --dry-run' >&2
  exit 1
fi

# C3: the script that runs is the one in the working directory's repo, started
# from its top level. These checks catch mistakes, not malicious code.
release_self="${BASH_SOURCE[0]}"
if [[ -L "$release_self" ]]; then
  echo 'release.sh: refusing a symlinked release.sh' >&2
  exit 1
fi
SCRIPT_DIR="$(cd -P -- "$(dirname -- "$release_self")" && pwd -P)" || {
  echo 'release.sh: cannot resolve its own folder' >&2
  exit 1
}
release_script_host="$SCRIPT_DIR"
if command -v cygpath >/dev/null; then release_script_host="$(cygpath -m "$SCRIPT_DIR")"; fi
release_script_top="$(git -C "$release_script_host" rev-parse --show-toplevel)" || {
  echo 'release.sh: its own folder is not in a git repo' >&2
  exit 1
}
release_script_prefix="$(git -C "$release_script_host" rev-parse --show-prefix)" || release_script_prefix=''
TOP="$(git rev-parse --show-toplevel)" || {
  echo 'release.sh: run it from the repo root' >&2
  exit 1
}
release_cwd_prefix="$(git rev-parse --show-prefix)" || release_cwd_prefix='?'
if [[ "$release_script_top" != "$TOP" || "$release_script_prefix" != scripts/release/ ]]; then
  echo 'release.sh: this release.sh belongs to another clone: run the one of the repo you are in' >&2
  exit 1
fi
if [[ -n "$release_cwd_prefix" ]]; then
  echo 'release.sh: run it from the repo root (bash scripts/release/release.sh ...)' >&2
  exit 1
fi
if [[ -L "$SCRIPT_DIR/sh" || ! -d "$SCRIPT_DIR/sh" ]]; then
  echo 'release.sh: scripts/release/sh is missing or a symlink' >&2
  exit 1
fi
readonly SCRIPT_DIR TOP

# L10: before sourcing anything, a live run checks that the files it is about
# to run are tracked, equal to HEAD and carry no assume-unchanged or
# skip-worktree bit (require_reviewed_code checks it again later).
if [[ "$DRY_RUN" = 0 ]]; then
  for release_file in release.sh sh/pins.sh sh/common.sh sh/phase-a.sh sh/phase-b.sh sh/reader.sh; do
    git ls-files --error-unmatch -- "scripts/release/$release_file" >/dev/null 2>&1 || {
      echo "release.sh: scripts/release/$release_file is not tracked" >&2
      exit 1
    }
  done
  git diff --quiet HEAD -- scripts/release || {
    echo 'release.sh: scripts/release differs from HEAD: run only the reviewed, committed scripts' >&2
    exit 1
  }
  release_index="$(git ls-files -v -- scripts/release)" || {
    echo 'release.sh: git ls-files failed' >&2
    exit 1
  }
  if grep -q '^[a-zS]' <<<"$release_index"; then
    echo 'release.sh: a file under scripts/release is marked assume-unchanged or skip-worktree' >&2
    exit 1
  fi
fi

for release_file in pins common phase-a phase-b reader; do
  if [[ ! -f "$SCRIPT_DIR/sh/$release_file.sh" || -L "$SCRIPT_DIR/sh/$release_file.sh" ]]; then
    echo "release.sh: scripts/release/sh/$release_file.sh is missing or a symlink" >&2
    exit 1
  fi
  # shellcheck source=/dev/null
  source "$SCRIPT_DIR/sh/$release_file.sh"
done
PROMPTED=0

# --accept-unfixed (C6): only issues on the reader's blocker list.
if [[ -n "$ARG_ACCEPT" ]]; then
  for release_n in ${ARG_ACCEPT//,/ }; do
    case " $READER_BLOCKERS " in
      *" $release_n "*) ;;
      *) usage_error '--accept-unfixed names an issue that is not in READER_BLOCKERS' ;;
    esac
  done
fi

# Each subcommand is called as a plain statement (security #200 C1).
case "$SUBCOMMAND" in
  phase-a) phase_a_main ;;
  phase-b) phase_b_main ;;
  reader) reader_main ;;
  image-bump-build) image_bump_build ;;
esac
