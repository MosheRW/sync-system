# Security review (plan): #142 build(deps): bump cross-spawn to >=7.1.0

Mode: plan. Reviewed: [architecture.md](architecture.md), [spec.md](spec.md),
`pnpm-lock.yaml`, root `package.json`, `pnpm-workspace.yaml`,
`.github/workflows/ci.yml`, and the published `cross-spawn` tarballs.

**Verdict: PASS** (critical 0, high 0, medium 0, low 2).

## Assets and trust boundaries

- **Developer and CI machines.** `cross-spawn` runs inside the `eslint` CLI
  (`pnpm lint`), on contributors' Windows machines and on Linux CI. It is
  dev-only: it is not in any packed tarball, image runtime, or service
  code path.
- **Supply chain.** The npm registry → `pnpm-lock.yaml` (integrity pin) →
  `pnpm install --frozen-lockfile` in CI and both Dockerfiles. The lockfile
  integrity hash is the control that ties what we review to what gets
  installed.

## Threats (STRIDE, brief)

| Threat | Who / how | Status |
|---|---|---|
| Elevation / tampering: command injection on Windows through batch-file argument escaping (GHSA-ghv9-86vm-4v8m, critical) | Someone who controls arguments that eslint passes to a spawned `.cmd`/`.bat` on a Windows dev machine | Fixed by 7.1.x. In this repo it's reachable only in theory (eslint's own spawns, with arguments from repo config), but the critical audit line blocks `RELEASING.md` step 2 and CI |
| Tampering: malicious or compromised new release | Takeover of the maintainer account, publishing a backdoored 7.1.x | Checked below: no sign of it |
| Tampering: lockfile drift | The refresh pulls other packages, or a resolution points at another registry | Covered by the required controls |
| DoS: behaviour change breaks `pnpm lint` on Windows | 7.1.x rewrote cmd.exe escaping and now throws on CR/LF in arguments | Low impact (dev tooling); covered by AC6 |

## Supply-chain checks on cross-spawn 7.1.2 (done now)

- **Integrity:** the registry tarball
  (`https://registry.npmjs.org/cross-spawn/-/cross-spawn-7.1.2.tgz`) has
  `sha512-8BPK2r+sKWC8sDinRwLwrFMq2lXTBBwzYYEB9LiCznfMurOi4FOvQflq3XOLGG+HPdMSVpe+k/s96+AtDEOgPg==`.
  The tarball I downloaded matches it. It has an npm registry signature,
  which I did not verify cryptographically here.
- **Source matches tag:** `gitHead` `9bfd202` is the upstream `v7.1.2` tag.
  All 6 JS files in the tarball (`index.js`, `lib/**`) are byte-identical to
  the files at that commit on GitHub.
- **Maintainer:** published by `satazor`, the same sole maintainer and
  publisher as 7.0.6. The GitHub advisory (published 2026-12-01) is the
  maintainer's own repo advisory, and it names v7.1.0 / v6.0.7 as the fixes.
  That backs up that the release is legitimate.
- **Dependencies:** unchanged from 7.0.6 (`path-key ^3.1.0`,
  `shebang-command ^2.0.0`, `which ^2.0.1`), so it adds no new transitive
  packages. `engines` is unchanged (`node >= 8`).
- **Install-time code:** no `preinstall`/`install`/`postinstall`. The new
  `prepare: husky` script doesn't run when you install a registry tarball.
- **Code diff 7.0.6 → 7.1.2:** limited to `lib/parse.js`,
  `lib/util/escape.js`, `lib/util/readShebang.js` and
  `lib/util/resolveCommand.js`. These are the batch-file escaping fix
  (quote-based escaping as in Rust's BatBadBut fix, `%` neutralisation,
  rejecting CR/LF, `/e:on /v:off`), plus fd cleanup and PATHEXT handling.
  The package has no network access, `eval`, or `Function`, and no new
  `require`s beyond Node built-ins and the three existing dependencies.
- **Caveats:** there is no npm provenance attestation, and the upstream
  release commit isn't GPG-verified. 7.0.6 didn't have these either. The
  release is fresh: 7.1.0, 7.1.1, 7.1.2 and 8.0.0 all came out between
  2026-11-28 18:48 and 2026-11-29 05:12 UTC. See L1.

## Refresh only vs override

I agree with the architect: **refresh only.** `eslint@9.39.5` declares
`^7.0.6`, so 7.1.2 sits inside the declared range. An override wouldn't
change the result. It would leave a permanent pin that forces 7.x on any
future consumer. CI already runs `pnpm audit --audit-level=high` (ci.yml
line 53), so a lockfile that regresses to `<7.1.0` would fail CI. That gives
the protection the override would add, without the upkeep. Either option is
secure. The override isn't needed.

## Findings

| # | Severity | Location | Issue | Fix |
|---|---|---|---|---|
| L1 | Low | architecture.md "Findings" / supply chain | 7.1.2 is about 3 days old, came out in a burst of 4 releases, and has no provenance attestation. A takeover of the maintainer account would look similar. I checked it (source matches the tag, the advisory comes from the maintainer, no install scripts, the diff is the fix) and found nothing wrong. The leftover risk is low. | No change to this plan. Optional follow-up: set pnpm `minimumReleaseAge` in `pnpm-workspace.yaml` so brand-new releases aren't picked up automatically. This needs an exclusion for urgent security fixes like this one. |
| L2 | Low | architecture.md "Risks" | 7.1.x throws a `TypeError` on CR/LF in arguments spawned through cmd.exe, and it changes how `.cmd` shims are quoted. That could break `pnpm lint` on Windows in rare cases. This is availability of dev tooling, not security. | Already covered: run `pnpm lint` on Windows and in CI (AC6). |

There are no critical, high or medium findings.

## Required controls (part of the plan)

1. **Lockfile-only diff.** `git diff main -- pnpm-lock.yaml` changes only the
   `cross-spawn` entries (package, snapshot, and the eslint snapshot
   reference). No other package versions move. `path-key 3.1.1`,
   `shebang-command 2.0.0` and `which 2.0.2` stay. No `package.json`,
   `.npmrc`, `pnpm-workspace.yaml` or `.pnpmfile.cjs` changes.
2. **Integrity pin.** The new `cross-spawn@7.1.2` lockfile entry has exactly
   `sha512-8BPK2r+sKWC8sDinRwLwrFMq2lXTBBwzYYEB9LiCznfMurOi4FOvQflq3XOLGG+HPdMSVpe+k/s96+AtDEOgPg==`
   and no `tarball:` field pointing at a non-default registry.
3. **Installs only through the pinned pnpm** (10.28.0, `packageManager`),
   and `pnpm install --frozen-lockfile` succeeds.
4. **Audit clean.** `pnpm audit --audit-level low` and `--audit-level high`
   both exit 0, or any new unrelated advisory goes into a follow-up issue
   (AC2).
5. **No resolution to `cross-spawn` `<7.1.0` or `>=8`.**
   `pnpm why -r cross-spawn` shows only 7.1.2.

## What I'll check in code mode

- Controls 1 to 5 above, against `gh pr diff 155` and the lockfile.
- gitleaks on the PR's commits, and `pnpm audit` (in place of `npm audit`,
  since this is a pnpm repo) at high and low levels.
- Every commit on the PR touches only `pnpm-lock.yaml` and
  `docs/issues/142/*`.
