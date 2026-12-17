---
'@mosherw/sync-system-server': patch
---

The server is now built and tested with `semver` 7.8.6, which fixes a
regular-expression denial of service (GHSA-rfgr-cjwv-66j6). Its declared
range (`^7.7.0`) already allows 7.8.6, so a fresh install picks it up; if
your lockfile pins an older 7.x, update `semver` to 7.8.6 or later. The
server uses `semver` only to parse operator configuration, its own version
and the Redis server version, so this is a hardening update.
