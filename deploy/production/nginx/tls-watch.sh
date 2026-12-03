#!/bin/sh
# Certificate watcher of the nginx container (production compose, #174,
# ADR 0033). start.sh runs it in the background with the certificate
# directory as $1.
#
# Every 30 s it compares a hash of fullchain.pem and privkey.pem with the one
# it recorded. On a change it runs `nginx -t`, then `nginx -s reload` (same
# container, same uid, no Docker socket), and records the new hash only when
# both succeeded; otherwise it retries 30 s later and nginx keeps its old
# config. The nginx healthcheck checks that this loop runs.
#
# It never logs the hash or anything else derived from the key or the
# certificate (security L8).

set -u

dir=$1
INTERVAL=30

fingerprint() {
  cat "$dir/fullchain.pem" "$dir/privkey.pem" 2>/dev/null | sha256sum
}

log() {
  printf 'sync-system tls-watch: %s\n' "$1" >&2
}

current=$(fingerprint)

child=''
trap 'if [ -n "$child" ]; then kill "$child" 2>/dev/null; fi; exit 0' TERM INT

while :; do
  sleep "$INTERVAL" &
  child=$!
  wait "$child"
  child=''

  next=$(fingerprint)
  if [ "$next" = "$current" ]; then
    continue
  fi
  if nginx -t -q >/dev/null 2>&1 && nginx -s reload >/dev/null 2>&1; then
    current=$next
    log 'certificate changed, reloaded'
  else
    log 'certificate changed, reload failed, retrying in 30 s'
  fi
done
