---
'@mosherw/sync-system-server': patch
---

Several instances on Redis now share the per-app wrong-door budget (60 wrong door codes per app per minute for method A joins): it is counted once in Redis instead of once per instance, so the door-code guessing budget no longer multiplies by the number of instances. Correct door codes are still not charged. A door attempt whose budget step cannot reach Redis closes with `1001` like other storage failures. The per-app `tokens.check` budget stays per instance, as documented in the operator guide. One instance without Redis is unchanged.
