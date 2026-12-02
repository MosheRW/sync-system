---
'@mosherw/sync-system-server': patch
---

A timer whose Redis claim reply was lost (a stall longer than `REDIS_COMMAND_TIMEOUT_MS`) now fires about one poll after the link is back, instead of up to 30 s late.
