#!/bin/sh
# certbot deploy hook of the production compose (#174, ADR 0033). certbot
# runs it after the first issuance and after every renewal; certbot.sh also
# runs it to re-copy an existing certificate. It is the only code that
# writes to the nginx-certs volume (security RC2).
#
# It copies only privkey.pem, then fullchain.pem, from the lineage into
# /nginx-certs/<domain>/: the directory 0750 and the files 0440, owned by
# root and group 101 (the certbot services run as 0:101), so nginx (uid 101)
# can read them and nothing else can. Each file is written to a unique temp
# file in the same directory and then renamed, so the change is atomic.

set -u

LIVE_BASE=/etc/letsencrypt/live
CERTS_BASE=/nginx-certs

fail() {
  printf 'sync-system deploy-hook: %s; nothing copied\n' "$1" >&2
  exit 1
}

# The same whole-value check as start.sh and certbot.sh (security RC1),
# before SYNC_DOMAIN is used in any path.
valid_domain() {
  case "$1" in
    '' | *[!a-z0-9.-]* | .* | *. | *..* | -* | *- | *.-* | *-.*) return 1 ;;
    *.*) ;;
    *) return 1 ;;
  esac
  case "$1" in
    *[!0-9.]*) ;;
    *) return 1 ;;
  esac
  [ "${#1}" -le 253 ] || return 1
  old_ifs=$IFS
  IFS=.
  set -f
  for label in $1; do
    if [ "${#label}" -gt 63 ]; then
      IFS=$old_ifs
      set +f
      return 1
    fi
  done
  IFS=$old_ifs
  set +f
  return 0
}

valid_domain "${SYNC_DOMAIN:-}" ||
  fail 'SYNC_DOMAIN must be a lowercase DNS name with at least one dot'

lineage="$LIVE_BASE/$SYNC_DOMAIN"
# Exactly the lineage of SYNC_DOMAIN, never a prefix match (security L8).
[ "${RENEWED_LINEAGE:-}" = "$lineage" ] ||
  fail "RENEWED_LINEAGE is not the lineage of $SYNC_DOMAIN"

dest="$CERTS_BASE/$SYNC_DOMAIN"

# Owner-only until the explicit chmod below; never wider than 0440.
umask 0077

tmp=''
cleanup() {
  if [ -n "$tmp" ]; then
    rm -f "$tmp"
  fi
}
trap cleanup EXIT
trap 'exit 1' INT TERM HUP

if [ ! -d "$dest" ]; then
  mkdir -m 0750 "$dest" || fail "can't create the nginx-certs directory for $SYNC_DOMAIN"
fi
chmod 0750 "$dest" || fail "can't set the mode of the nginx-certs directory for $SYNC_DOMAIN"

# The key first: nginx -t in the watcher rejects a pair that doesn't match,
# so a half-finished copy is never loaded.
for file in privkey.pem fullchain.pem; do
  [ -r "$lineage/$file" ] || fail "$file is missing from the lineage of $SYNC_DOMAIN"
  # mktemp creates the file 0600; a unique name means a temp file left by an
  # interrupted run can never block this one (security N2).
  tmp=$(mktemp "$dest/.$file.XXXXXX") || fail "can't create a temp file for $file"
  cat "$lineage/$file" >"$tmp" || fail "can't copy $file"
  chmod 0440 "$tmp" || fail "can't set the mode of $file"
  mv -f "$tmp" "$dest/$file" || fail "can't replace $file"
  tmp=''
done

printf 'sync-system deploy-hook: copied the certificate for %s to nginx-certs\n' "$SYNC_DOMAIN" >&2
