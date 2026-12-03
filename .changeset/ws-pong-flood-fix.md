---
'@mosherw/sync-system-server': patch
'@mosherw/sync-system-client': patch
---

The server now depends on `ws` 8.23.0 or later, which fixes a memory exhaustion from queued pongs when a peer floods pings (GHSA-37g9-w4hg-h9qr). The server does not answer pings automatically (`autoPong` is off), so this is a hardening update. The client README now tells Node users who inject `ws` to use 8.23.0 or later.
