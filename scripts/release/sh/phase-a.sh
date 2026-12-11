#!/usr/bin/env bash
# Phase A of RELEASING.md: the release PR (changesets, version bump,
# changelog, dry run). Keeps no state: every step is re-derived from git.
# Reports the PR read-only; never merges, approves or closes anything.
# Sourced by release.sh, never run.

# The files `pnpm changeset version` may change (C9).
PHASE_A_RELEASE_FILES='packages/protocol/package.json packages/client/package.json packages/react/package.json apps/sync-server/package.json packages/protocol/CHANGELOG.md packages/client/CHANGELOG.md packages/react/CHANGELOG.md apps/sync-server/CHANGELOG.md'

phase_a_main() {
  local BRANCH DEFAULT CHANGESETS NEWV
  BRANCH="$(git symbolic-ref --quiet --short HEAD)" || die 'HEAD is detached: switch to the release branch'
  DEFAULT="$(git symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>/dev/null)" || DEFAULT='origin/main'
  DEFAULT="${DEFAULT#origin/}"
  case "$BRANCH" in
    main | "$DEFAULT") die "on $BRANCH: run Phase A on a release branch, never on the default branch" ;;
  esac
  CHANGESETS="$(find .changeset -maxdepth 1 -type f -name '*.md' ! -name README.md | LC_ALL=C sort)" || die 'cannot list .changeset'
  if [ "$DRY_RUN" = 1 ]; then
    phase_a_dry_run "$BRANCH" "$CHANGESETS"
    return 0
  fi
  require_live
  require_reviewed_code
  confirm "Prepare the release on the branch $BRANCH?" || die 'stopped'
  if [ -n "$CHANGESETS" ]; then
    say 'Pending changesets:'
    say "$CHANGESETS"
    [ -x node_modules/.bin/changeset ] || die 'the changesets CLI is not installed: run pnpm install first'
    confirm 'Run pnpm changeset version (bumps the fixed group and writes the changelogs)?' || die 'stopped before the version bump'
    env -u MSYS_NO_PATHCONV pnpm changeset version || die 'pnpm changeset version failed'
    git diff --stat || die 'git diff failed'
    NEWV="$(fixed_group_version)" || die 'the four package versions differ'
    check_version "$NEWV"
    say "The four packages are now at $NEWV."
    phase_a_files_guard
    confirm "Commit them as chore(release): version packages for $NEWV?" || die 'not committed: inspect and commit by hand (RELEASING.md Manual recovery)'
    git add -- "${PHASE_A_FILES[@]}" || die 'git add failed'
    git commit -m "chore(release): version packages for $NEWV" || die 'git commit failed'
  else
    NEWV="$(fixed_group_version)" || die 'the four package versions differ'
    check_version "$NEWV"
    [ "$(git log -1 --format=%s)" = "chore(release): version packages for $NEWV" ] || die 'no pending changeset in .changeset/ and no version commit at HEAD: nothing to release'
    say "The version commit for $NEWV is at HEAD already."
  fi
  if confirm "Run the Phase B dry run on $BRANCH now (release.sh phase-b --dry-run; the full build container, 10+ minutes)?"; then
    bash "$SCRIPT_DIR/release.sh" phase-b --dry-run || die 'the Phase B dry run failed: fix it before the release PR is merged'
  fi
  phase_a_push "$BRANCH"
  phase_a_pr_status "$BRANCH"
}

# The version of the four packages of the fixed group; stops unless they agree.
fixed_group_version() {
  local p v first=''
  for p in packages/protocol packages/client packages/react apps/sync-server; do
    v="$(sed -n 's/^  "version": "\([^"]*\)",\{0,1\}$/\1/p' "$p/package.json" | head -n 1)"
    if [ -z "$first" ]; then first="$v"; fi
    [ "$v" = "$first" ] || die "$p is at $v, not $first: the four versions must agree"
  done
  printf '%s\n' "$first"
}

# C9: only the four package.json, the four CHANGELOG.md and deleted
# .changeset/*.md files changed; they are staged by name, never git add -A.
phase_a_files_guard() {
  local STATUS line code path
  PHASE_A_FILES=()
  STATUS="$(git status --porcelain=v1 --untracked-files=all)" || die 'git status failed'
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    code="${line:0:2}"
    path="${line:3}"
    case " $PHASE_A_RELEASE_FILES " in
      *" $path "*)
        case "$code" in ' M' | 'M ' | MM | '??' | 'A ' | AM) ;; *) die "unexpected change ($code) to $path" ;; esac
        ;;
      *)
        case "$path" in
          .changeset/README.md | .changeset/config.json) die "pnpm changeset version changed $path: inspect it (RELEASING.md Manual recovery)" ;;
          .changeset/*.md)
            case "$code" in ' D' | 'D ') ;; *) die "unexpected change ($code) to $path" ;; esac
            ;;
          *) die "pnpm changeset version changed $path, which is not a release file: inspect it (RELEASING.md Manual recovery)" ;;
        esac
        ;;
    esac
    PHASE_A_FILES+=("$path")
  done <<<"$STATUS"
  [ "${#PHASE_A_FILES[@]}" -gt 0 ] || die 'nothing changed'
}

# Pushes the release branch (never main), after a y/N.
phase_a_push() {
  require_live
  case "$1" in main | '') die 'never push main from Phase A' ;; esac
  if ! confirm "Push $1 to origin (git push -u origin $1)?"; then
    say 'not pushed: push it yourself and open the release PR'
    return 0
  fi
  git push -u origin "$1" || die 'git push failed'
}

# Reports the release PR read-only: state, draft, mergeable, review decision,
# checks. Never waits for a reviewer.
phase_a_pr_status() {
  local OUT
  if ! gh auth status >/dev/null 2>&1; then
    say 'gh is not logged in: PR state skipped'
    return 0
  fi
  if ! OUT="$(gh pr view "$1" --json number,state,isDraft,mergeable,reviewDecision,statusCheckRollup \
    --jq '"#\(.number) \(.state) draft=\(.isDraft) mergeable=\(.mergeable) review=\(.reviewDecision // "none")", (.statusCheckRollup[]? | "  \(.name // .context): \(.conclusion // .state)")')"; then
    say "no pull request for $1 yet: open it (gh pr create), then run phase-a --dry-run to see its state"
    return 0
  fi
  say 'The release PR (read-only):'
  say "$OUT"
  say 'Review it and merge it yourself; then run release.sh phase-b at the merge commit.'
}

# The dry run: the checks, the pending changesets, the PR state; no version
# bump, commit or push.
phase_a_dry_run() {
  local NEWV
  say "Phase A dry run on $1"
  if [ -n "$(git status --porcelain)" ]; then say 'note: the working tree is not clean (a live run stops here)'; fi
  if [ -n "$2" ]; then
    say 'Pending changesets:'
    say "$2"
  else
    say 'no pending changeset in .changeset/ (a live run needs one, or the version commit at HEAD)'
  fi
  if [ -x node_modules/.bin/changeset ]; then
    env -u MSYS_NO_PATHCONV pnpm changeset status || die 'pnpm changeset status failed'
  else
    skip 'pnpm changeset status (dependencies not installed: pnpm install)'
  fi
  NEWV="$(fixed_group_version)" || die 'the four package versions differ'
  say "The four packages are at $NEWV."
  skip 'pnpm changeset version, the version commit and git push'
  skip 'the Phase B dry run (run release.sh phase-b --dry-run)'
  phase_a_pr_status "$1"
  say 'Phase A dry run done.'
}
