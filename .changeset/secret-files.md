---
'@mosherw/sync-system-server': minor
---

**Secrets from files (#58):** `TOKEN_SECRET_FILE`, `TOKEN_SECRET_PREVIOUS_FILE`
and `REDIS_URL_FILE` read the value from a file once at startup (Docker or
Kubernetes secrets), as an alternative to `TOKEN_SECRET`,
`TOKEN_SECRET_PREVIOUS` and `REDIS_URL`. Setting both `X` and `X_FILE` is a
`Config error`; one trailing newline is removed; files over 4 KiB are
refused. The content is never printed, and the path only for an entry that
exists. Token secrets are also kept out of logs and string conversions in
more places. Unset, nothing changes.
