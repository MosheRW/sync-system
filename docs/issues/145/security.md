# Security review (plan): #145 re-check the builder right before the push build

Mode: plan, round 1. Reviewed: [spec.md](spec.md), [architecture.md](architecture.md),
`RELEASING.md` step 6 and R4 push blocks on `fix/145-builder-recheck`
(base `fix/146-148-release-test-tidy`), `apps/sync-server/test/release-files.test.ts`
(#108 pins), and the earlier reviews [#108](../108/security.md) (L-2, L-3) and
[#122](../122/security.md).

**Verdict: PASS** (critical 0, high 0, medium 0, low 2 advisories).

## Assets and trust boundaries
- **Registry credentials:** the GHCR classic token (`write:packages`) and the
  Docker Hub "Read & Write" token. They are logged in to a temporary
  `DOCKER_CONFIG="$CFG"` and reach BuildKit only through the buildx session
  during `docker buildx build --push`.
- **The pinned BuildKit** (`moby/buildkit:v0.35.1@sha256:baf6...`), node
  `sync-release0` of builder `sync-release`, the only builder allowed to receive
  the credentials and to produce the published images.
- **Builder store** (`BUILDX_CONFIG`, kept on the host config) and the local
  Docker engine: both are under the maintainer's local account.
- Boundary: maintainer's shell and the local Docker engine (trusted, but
  mutable while the tokens are typed) versus the BuildKit process that receives
  the credentials.

## Threats (STRIDE, brief)
- **Spoofing / Elevation (the gap L-2 closes):** between the pre-prompt check and
  the build, something on the host (another terminal, a script, a stray
  `docker buildx` command) replaces `buildx_buildkit_sync-release0` or changes
  the `sync-release` builder. The build then hands the registry logins to a
  BuildKit that was never checked, which could keep them or push a tampered
  image under the release tags.
- **Information disclosure:** the new lines must not print, export or pass a
  token; must not hand the fresh logins to `buildx inspect` or `docker inspect`.
- **Tampering with the control itself:** the re-check must not weaken the
  existing #108 pre-prompt check (fail early, before any token is created).

Precondition for every scenario above: write access to the maintainer's local
Docker engine or builder store during a window of a few minutes. That is
already local compromise, which is why L-2 was rated Low and why this fix
stays Low-impact hardening.

## Q1: Option A vs Option B (security view)

**Recommendation: Option B** (repeat `NODES=` read + single-node assertion +
`RUN=` read + compare; checks count 6 to 10).

- **Option A** (only `RUN=` + compare) checks one container by name. It does not
  see a builder that was changed rather than its container replaced: a
  `docker buildx create --append --name sync-release ...` during the prompts
  adds a second node. buildx then schedules one of the two platforms
  (e.g. `linux/arm64`) on that node, and the buildx session gives it the
  registry auth for the push, while `buildx_buildkit_sync-release0` still runs
  the pinned image and the A re-check passes. A gives a re-check that looks
  complete but covers only part of the state the build actually uses.
- **Option B** re-checks the full builder state #108 decided matters (C3: one
  `docker-container` node named `sync-release0`; C1/C6: it runs the pinned
  BuildKit) at the point the credentials are used. The two extra lines are
  byte-identical copies of lines already pinned by #108's tests, read only
  the builder store (`buildx inspect` without `--bootstrap`: no pull, no
  start, no network, no credential use), and run under the same per-command
  `DOCKER_CONFIG="$HOST_CFG"` prefix as the pre-prompt lines, so they read the
  same `BUILDX_CONFIG` store the build uses.
- Cost of B: two lines per block and a count of 10 instead of 8. No new attack
  surface.

Either option is acceptable from a blocking standpoint (the residual gap in A
is Low, local-only). B is the better control for the same risk and I recommend
it. If the user picks A, record the `--append` gap as an accepted Low in the
step 6 prose or in `STATE.md` → "Deviations from plan".

Both options correctly **do not repeat `--bootstrap`** after the logins: a
bootstrap at that point could pull the BuildKit image with the new temporary
credentials. Keep it that way.

## Findings in the plan
No critical, high or medium findings. Plan claims verified against the code:

- The re-check lines use `DOCKER_CONFIG="$HOST_CFG"` only as a per-command
  prefix inside `$(...)`; the exported `DOCKER_CONFIG="$CFG"` stays for the
  build and the `trap` (AC5 holds).
- With `set -euo pipefail`, a failing inspect gives `|| RUN=''` / `|| NODES=''`,
  and the compare / assertion fail closed with `exit 1`, which fires the
  existing `trap` (both logouts, `rm -rf "$DOCKER_CONFIG"`).
- `T` is already unset at that point and the new lines reference no `T` or `S`;
  the only variable echoed is `$RUN`, an image reference from the local engine.
- Existing #108 tests: `at()` uses `findIndex` (first occurrence), so the order
  assertions keep seeing the pre-prompt lines; the
  `lines.filter(startsWith('DOCKER_CONFIG='))` pin still equals only the
  bootstrap line, since the copies start with `NODES=` / `RUN=` / `[`. The
  `checks()` filter regex matches the 4 copied lines under B (6 + 4 = 10) or
  2 under A (8); the plan's counts are correct.

| # | Severity | Location | Issue | Fix |
|---|---|---|---|---|
| L-1 | Low | architecture.md "Risks": window between re-check and build | One command remains between the re-check and `docker buildx build`; a host-level actor could still race it. Not closable from a shell script. | Accept (documented in the plan). If the container is only removed in that window, buildx recreates it from the stored config, which carries the pinned `image=` driver-opt. |
| L-2 | Low | Both push blocks, `RUN=` check (pre-existing #108 design, out of scope) | `.Config.Image` proves which image the container was created from, not how it was started (a hand-made container named `buildx_buildkit_sync-release0` from the pinned image with an overridden entrypoint or extra mounts would pass). Needs local engine access. | Advisory, no change in #145. A later hardening issue could also compare `.Config.Entrypoint`/`.Config.Cmd` or the container's buildx labels. |

## Required controls (part of the plan)
- **RC1.** The re-check sits after the last `unset T` and directly before
  `docker buildx build --builder sync-release` in both step 6 and R4, and is
  byte-identical in both blocks (AC1, AC2, AC7).
- **RC2.** No `--bootstrap`, no `export`, no reassignment of `DOCKER_CONFIG`,
  no reference to `T`, `S`, or any token in the re-check; host config only as
  the per-command prefix (AC5). `export DOCKER_CONFIG=` still appears exactly
  once per block.
- **RC3.** Each re-check stop fails closed (`exit 1`, so the `trap` logs out
  and removes the temporary config) and prints only image references and the
  recovery text (AC3).
- **RC4.** The pre-prompt check (single node, `--bootstrap`, `RUN=`, compare)
  is unchanged and still before the first `read -rs -p` (AC4).
- **RC5.** The step 6 prose tells the maintainer that a stop at the re-check
  comes after the logins, so both tokens must be revoked (the plan's sentence
  "...the `trap` has logged out, and you revoke both tokens" satisfies this);
  new tokens are created for any retry.
- **RC6 (if Option B is chosen).** The `NODES=` read and single-node assertion
  are repeated as well, so the re-check covers a builder with an appended node.

## What I will check in code mode
- `gh pr diff 156` touches only `RELEASING.md` and `release-files.test.ts`
  (plus docs under `docs/issues/145/`).
- RC1 to RC6 in the diff, with the new `it.each` asserting them for both blocks.
- `checks()` count updated to the chosen option (10 for B, 8 for A) with the
  #145 comment; R4 equals step 6.
- No secret, token or credential path printed or added; gitleaks over the PR
  commits; `npm audit --audit-level=high` (no dependency change expected).
