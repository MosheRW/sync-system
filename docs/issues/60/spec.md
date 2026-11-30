# Spec: #60 docs: harden the Swarm deployment guidance (follow-up to #51)

Issue: https://github.com/MosheRW/sync-system/issues/60
Path: fast. Change type: docs.

## Problem
`docs/operator-guide.md` ("Passing secrets to the container", Swarm bullets, and
the nginx reverse-proxy example) has two Swarm gaps found in the round-3 reviews
of PR #57:

- **A5 (security, low):** Swarm overlay data traffic is not encrypted by default.
  On a multi-node Swarm, proxy-to-server traffic (tokens, messages) crosses the
  network between nodes as plain HTTP/WebSocket.
- **N1 (QA, low):** with the proxy port published through the Swarm routing mesh
  (the default), the proxy sees internal 10.0.0.x addresses, not client IPs. The
  nginx example's `allow 10.0.0.0/8` on `/health` and `/ready` would admit every
  client, and `limit_conn perip` would treat all clients as one address.

Context: #58 (PR #76, merged) rewrote the secrets section around
`TOKEN_SECRET_FILE`, `TOKEN_SECRET_PREVIOUS_FILE`, `REDIS_URL_FILE` and
`/run/secrets/<name>`, and left the Swarm bullet content to this issue.

## User story
As an operator deploying on a multi-node Docker Swarm, I want the guide to tell me
how to keep proxy-to-server traffic encrypted and how to keep real client IPs
visible to nginx, so that tokens and messages are not sent in clear between nodes
and the allow-list and per-IP limits actually work.

## Acceptance criteria
- [ ] The Swarm guidance covers overlay encryption (`driver_opts: { encrypted: "true" }`)
      or same-node placement for multi-node Swarms.
- [ ] The Swarm guidance makes the proxy see real client addresses (long-syntax
      port with `mode: host`), or explains how the nginx allow-list and per-IP
      limits must change under Swarm.
- [ ] Both claims are checked in a throwaway multi-node Swarm (e.g. docker:dind;
      Docker 29.2.0 available locally), with the Docker version named in the guide
      or PR; anything not verified is phrased conservatively.
- [ ] Lint (including link check) and `pnpm test` still pass. Known red on main:
      release-files L11 test until PR #104 merges (pre-existing, not a regression).
- [ ] Secret-file guidance stays correct: secret files readable by uid 1000
      (mode 400 / owner change), never world-readable or root.
- [ ] The #51 repo-hygiene strings remain in the guide: `--env-file`,
      `docker inspect`, `600`, `TOKEN_SECRET_FILE`, `/run/secrets/`.

## Out of scope
- Rewriting the rest of the secrets section (done in #58).
- Changes to `repo-hygiene.test.ts` (#59, #56) and `docs/roadmap.md`.
- Non-Swarm deployments (plain compose, Kubernetes), and code changes.
- Edits to the guide beyond the Swarm bullets and the nginx example, since
  parallel sessions #59 and #56 touch nearby files.

## Open questions
- None. (CI is paused per #54, so checks run locally.)
