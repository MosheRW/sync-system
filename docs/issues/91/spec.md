# Spec: #91 ci: ESLint needs >1.5 GB heap, release step 2 fails on a 2 GB Docker engine

Issue: https://github.com/MosheRW/sync-system/issues/91 (follow-up to #81, PR #84)

## Problem
ESLint runs out of memory at Node's default heap in the RELEASING.md step 2
build container (Docker Desktop VM with 2 GB gives about a 1 GB heap). It also
fails at 1.5 GB in Docker and at 1 GB on the host, pre-dating #81. With
`NODE_OPTIONS=--max-old-space-size=1900` all checks pass, but the container was
once OOM-killed (exit 137) when another container shared the engine.

## Acceptance criteria
- [ ] Lint passes in the RELEASING.md step 2 build container on a 2 GB Docker engine, or the documented minimum memory is stated in RELEASING.md.
- [ ] The chosen fix is applied consistently to the release container and CI.
- [ ] Peak lint heap is measured and recorded in the PR.

## Out of scope
- `docs/roadmap.md` (do not edit).
- Unrelated lint rule changes or new lint rules.

## Open questions
- Which option to take is an open decision for the user at Gate 2, to be proposed by the architect: (a) reduce lint memory (narrow type-aware rules scope, lint per package), (b) set `NODE_OPTIONS` in the release and CI container, (c) document a minimum Docker memory in RELEASING.md.
