# 0036. Release script: dry run without a terminal, live runs only in one

- Status: Accepted
- Date: 2026-12-10
- Issue: #200

## Context

`scripts/release/release.sh` (#200) replaces the copy-paste blocks of
`RELEASING.md`. The spec asks for two things that pull against each other:

- "Non-interactive use (no TTY) fails with a clear message instead of
  proceeding." A live run reads tokens at `read -rs` prompts and asks y/N
  before every tag, push, publish, login and release; piping answers into it
  (`yes | release.sh ...`) or running it from an agent must be impossible.
- "QA validates through dry run only", and "the dry-run execution test is
  skipped when Docker is not available". QA is an agent and tests run under
  `node --test`: neither has a terminal on stdin.

A dry run needs no credential and changes nothing outside its own
`mktemp -d` folder, but some of its steps still ask questions in a live
run (for example step 4's "are these the three lines you kept from step 2?").

## Options

1. **A terminal for every run, dry run included.** Simplest rule. But QA and
   the tests cannot run the dry run at all (a pseudo-terminal wrapper such as
   `script(1)` is not in Git Bash and would only fake the terminal anyway), so
   the spec's dry-run test and QA's dry run become manual-only.
2. **Live runs need a terminal; `--dry-run` runs with or without one.** In a
   dry run every state-changing step is skipped and printed before it could
   ask; the credential functions start with `require_live`, so no token
   prompt is reachable; the few informational questions of credential-free
   checks are answered automatically and printed with an
   `[dry run] auto-answered` prefix. A live run without a terminal on stdin
   stops before any check.
3. **An environment variable that allows a live run without a terminal.**
   Rejected: it is exactly the non-interactive release the spec forbids, and
   an agent could set it.

## Decision

Option 2, chosen by the maintainer at Gate 2 of #200: live runs refuse without a terminal on stdin; dry
runs run either way and never reach a token prompt or a state change. It
keeps the spec's refusal for everything that matters (tokens, tags, pushes,
publishes, releases) and still lets QA and the tests run the dry run.

## Consequences

- `release.sh` decides live or dry run once, from the `--dry-run` flag, into a
  read-only variable; nothing in the environment can switch it.
- Every credential and state-changing function calls `require_live` first, and
  a static test checks that (and that `read -rs` appears only in those
  functions).
- The behavioural tests run the dry runs with stubbed `docker`, `git` and
  `gh` on `PATH` and check that no forbidden command (tag push, login,
  `--push`, `npm publish`, `gh release create`) is ever executed.
- A dry run without a terminal is also a dry run an agent can start; that is
  intended (QA), and it holds no credential.
- How auto-answering is kept away from the gates (security plan review, C5):
  `require_live` checks both the read-only mode variable and `[ -t 0 ]`. The
  y/N gate `confirm` never auto-answers: reached in a dry run, it stops the run
  with "confirm reached in a dry run". Only a separate `ask_info` helper, used
  for informational questions, auto-answers in a dry run.
- A dry run never reads, resumes, writes or removes a live
  `$HOME/sync-release-*` folder, even of the same version; its state and every
  `rm -rf` stay inside its own `mktemp -d` folder.
