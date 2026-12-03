---
'@mosherw/sync-system-server': patch
---

A timer handler that throws no longer stops the other timers claimed in the same poll: it is logged (`timer_fire_failed`, error name and frames only) and runs again after its lease. A stored timer with a negative `at` is now dropped as invalid instead of firing once after the lease.
