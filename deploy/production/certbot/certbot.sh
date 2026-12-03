#!/bin/sh
# Entrypoint of the two certbot services of the production compose (#174,
# ADR 0033). Run as `/bin/sh /opt/sync-system/certbot.sh <mode>`.
#
#   bootstrap  First certificate (certbot-bootstrap service, run by hand with
#              `run --rm --service-ports certbot-bootstrap` while nginx is
#              stopped): certbot standalone on port 8080 (host port 80).
#              With a certificate already present it only re-copies it into
#              nginx-certs, except a staging certificate while
#              ACME_STAGING=0, which is re-issued from production. It never
#              retries: a person is watching.
#   loop       Renewals (certbot service): every 12 h, through the webroot
#              that nginx serves; 1 h after a failure. It never issues.
#   dry-run    The renewal check: the same renew command with --dry-run.
#
# Every mode validates SYNC_DOMAIN on the whole value before any certbot
# call or path use (security RC1). Messages never print a rejected value or
# ACME_EMAIL (security RC7, N3).

set -u

LIVE_BASE=/etc/letsencrypt/live
RENEWAL_BASE=/etc/letsencrypt/renewal
NGINX_CERTS=/nginx-certs
HOOK='/bin/sh /opt/sync-system/deploy-hook.sh'
DC='docker compose --env-file <env file> -f compose.production.yaml'

log() {
  printf 'sync-system certbot: %s\n' "$1" >&2
}

usage() {
  printf 'usage: certbot.sh bootstrap | loop | dry-run\n' >&2
  exit 2
}

config_error() {
  log "config error: $1"
  exit 1
}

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

# Exactly one '@' with text on both sides, only [A-Za-z0-9._%+@-].
valid_email() {
  case "$1" in
    '' | *[!A-Za-z0-9._%+@-]* | *@*@* | @* | *@) return 1 ;;
    *@*) return 0 ;;
    *) return 1 ;;
  esac
}

check_domain() {
  valid_domain "${SYNC_DOMAIN:-}" ||
    config_error 'SYNC_DOMAIN must be a lowercase DNS name with at least one dot (e.g. sync.example.org), not an IP address'
}

check_bootstrap_env() {
  valid_email "${ACME_EMAIL:-}" ||
    config_error 'ACME_EMAIL must be one email address (letters, digits and ._%+- around a single @)'
  [ "${ACME_AGREE_TOS:-}" = yes ] ||
    config_error 'ACME_AGREE_TOS must be exactly yes (you accept the Let'"'"'s Encrypt Subscriber Agreement)'
  case "${ACME_STAGING:-}" in
    0 | 1) ;;
    *) config_error 'ACME_STAGING must be 0 (production) or 1 (staging)' ;;
  esac
}

# Runs a command in the background and waits for it, so TERM and INT stop
# the script at once. Sets $rc.
child=''
trap 'if [ -n "$child" ]; then kill "$child" 2>/dev/null; fi; exit 143' TERM
trap 'if [ -n "$child" ]; then kill "$child" 2>/dev/null; fi; exit 130' INT

run() {
  "$@" &
  child=$!
  wait "$child"
  rc=$?
  child=''
}

pause() {
  run sleep "$1"
}

recopy() {
  RENEWED_LINEAGE="$LIVE_BASE/$SYNC_DOMAIN" $HOOK
}

bootstrap_hints() {
  log 'the bootstrap failed (it does not retry). Check, then run it again:'
  log "  - the DNS A record of $SYNC_DOMAIN points to this host (IPv4)"
  log '  - host port 80 is reachable from the internet and free (run down first)'
  log '  - the Let'"'"'s Encrypt rate limits (failed validations per hour)'
  log '  - try ACME_STAGING=1 first; see docs/production.md, "Troubleshooting"'
}

do_bootstrap() {
  check_domain
  check_bootstrap_env
  live="$LIVE_BASE/$SYNC_DOMAIN"
  set --
  if [ -f "$live/fullchain.pem" ]; then
    if [ "$ACME_STAGING" = 0 ] && grep -q 'acme-staging' "$RENEWAL_BASE/$SYNC_DOMAIN.conf" 2>/dev/null; then
      log "the certificate for $SYNC_DOMAIN is a staging one; getting a production certificate"
      set -- --force-renewal
    else
      log "a certificate for $SYNC_DOMAIN already exists; copying it to nginx-certs (nothing issued)"
      if ! recopy; then
        log 'the copy to nginx-certs failed'
        exit 1
      fi
      log "done. Next: $DC up -d"
      exit 0
    fi
  fi
  if [ "$ACME_STAGING" = 1 ]; then
    log 'using the Let'"'"'s Encrypt staging server (the certificate is not trusted by browsers)'
    set -- "$@" --test-cert
  fi
  run certbot certonly --standalone --preferred-challenges http --http-01-port 8080 \
    -d "$SYNC_DOMAIN" --cert-name "$SYNC_DOMAIN" \
    --email "$ACME_EMAIL" --agree-tos --no-eff-email --non-interactive \
    --key-type ecdsa --deploy-hook "$HOOK" "$@"
  if [ "$rc" -ne 0 ]; then
    bootstrap_hints
    exit 1
  fi
  log "certificate ready for $SYNC_DOMAIN. Next: $DC up -d"
  exit 0
}

do_loop() {
  check_domain
  live="$LIVE_BASE/$SYNC_DOMAIN"
  while :; do
    if [ ! -f "$live/fullchain.pem" ]; then
      log "no certificate for $SYNC_DOMAIN; the renewal loop never issues one. Run: $DC run --rm --service-ports certbot-bootstrap (see docs/production.md, \"First run\")"
      pause 3600
      continue
    fi
    if ! cmp -s "$live/fullchain.pem" "$NGINX_CERTS/$SYNC_DOMAIN/fullchain.pem" ||
      ! cmp -s "$live/privkey.pem" "$NGINX_CERTS/$SYNC_DOMAIN/privkey.pem"; then
      recopy || log 'the copy to nginx-certs failed; retrying after the next renewal check'
    fi
    # --webroot -w overrides the stored standalone authenticator of a
    # bootstrapped lineage (ADR 0033).
    run certbot renew --cert-name "$SYNC_DOMAIN" --webroot -w /var/www/certbot \
      --deploy-hook "$HOOK" --non-interactive
    if [ "$rc" -eq 0 ]; then
      pause 43200
    else
      log 'renewal failed; retrying in 1 h'
      pause 3600
    fi
  done
}

do_dry_run() {
  check_domain
  if [ ! -f "$LIVE_BASE/$SYNC_DOMAIN/fullchain.pem" ]; then
    log "no certificate for $SYNC_DOMAIN; run the bootstrap first"
    exit 1
  fi
  run certbot renew --cert-name "$SYNC_DOMAIN" --webroot -w /var/www/certbot \
    --dry-run --non-interactive --no-random-sleep-on-renew
  exit "$rc"
}

case "${1:-}" in
  bootstrap) do_bootstrap ;;
  loop) do_loop ;;
  dry-run) do_dry_run ;;
  *) usage ;;
esac
