---
'@mosherw/sync-system-server': patch
---

The server now requires `semver` 7.8.6 or later (declared range
`^7.8.6`, up from `^7.7.0`), which fixes a regular-expression denial of
service (GHSA-rfgr-cjwv-66j6). Installs that pinned an older 7.x pick up
7.8.6 on their next install. The server uses `semver` to parse operator
configuration, its own version and the Redis server version, and also to
check the client's `appVersion` in the handshake. That last check runs on
network input, but only after the API key is accepted and on a value
capped at 64 characters, so the risk is low and this is a hardening
update.
