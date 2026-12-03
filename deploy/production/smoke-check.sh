#!/bin/sh
# Smoke check of a running production stack (#174). Needs curl.
#
#   sh deploy/production/smoke-check.sh <domain>
#
# Optional env:
#   SMOKE_RESOLVE=127.0.0.1   connect to this IPv4 instead of the DNS answer
#                             (curl --resolve), e.g. on the host itself
#   SMOKE_INSECURE=1          accept a self-signed certificate (local runs only)
#   SMOKE_HTTP_PORT=80        host ports, when a local run maps them elsewhere
#   SMOKE_HTTPS_PORT=443
#   SMOKE_COMPOSE='docker compose --env-file <env> -f compose.production.yaml'
#                             also check the modes of the copied certificate
#                             and key inside the nginx container (security RC2)
#
# It stops at the first failed check with exit 1, and prints the served
# certificate's expiry date. It never prints a key or a secret.

set -u

domain=${1:-}
case "$domain" in
  '' | *[!a-z0-9.-]*)
    printf 'usage: smoke-check.sh <domain> (a lowercase DNS name)\n' >&2
    exit 2
    ;;
esac

http_port=${SMOKE_HTTP_PORT:-80}
https_port=${SMOKE_HTTPS_PORT:-443}
case "$http_port$https_port" in
  *[!0-9]*)
    printf 'SMOKE_HTTP_PORT and SMOKE_HTTPS_PORT must be numbers\n' >&2
    exit 2
    ;;
esac

if [ "$http_port" = 80 ]; then http_base="http://$domain"; else http_base="http://$domain:$http_port"; fi
if [ "$https_port" = 443 ]; then https_base="https://$domain"; else https_base="https://$domain:$https_port"; fi

set -- --silent --show-error --max-time 10
if [ -n "${SMOKE_RESOLVE:-}" ]; then
  set -- "$@" --resolve "$domain:$http_port:$SMOKE_RESOLVE" --resolve "$domain:$https_port:$SMOKE_RESOLVE"
fi
if [ "${SMOKE_INSECURE:-0}" = 1 ]; then
  set -- "$@" --insecure
fi

work=$(mktemp -d) || exit 1
trap 'rm -rf "$work"' EXIT

pass() {
  printf 'ok   %s\n' "$1"
}

fail() {
  printf 'FAIL %s\n' "$1" >&2
  exit 1
}

# status <url> [curl options...]: prints the HTTP status, keeps the headers
# in $work/headers.
status() {
  url=$1
  shift
  curl "$@" --output /dev/null --dump-header "$work/headers" --write-out '%{http_code}' "$url" 2>/dev/null
}

# header_count <name>: how many times the header appears in $work/headers.
header_count() {
  grep -ci "^$1:" "$work/headers"
}

expect_status() {
  got=$1
  want=$2
  what=$3
  [ "$got" = "$want" ] || fail "$what: expected $want, got $got"
  pass "$what: $want"
}

# AC4: the reader over HTTPS, with its CSP naming the same-origin sync URL.
code=$(status "$https_base/" "$@")
expect_status "$code" 200 "GET $https_base/"
grep -qi "^content-security-policy:.*connect-src 'self' wss://$domain" "$work/headers" ||
  fail "the reader CSP does not allow wss://$domain"
pass "reader CSP connect-src allows wss://$domain"

# AC13 and security RC3: the security headers, each exactly once.
for name in strict-transport-security x-content-type-options referrer-policy x-frame-options; do
  n=$(header_count "$name")
  [ "$n" = 1 ] || fail "$name appears $n times on /, expected once"
done
pass 'HSTS, nosniff, Referrer-Policy and X-Frame-Options appear once on /'

# AC4: the WebSocket handshake. curl stops after --max-time; the status line
# is read from the dumped headers.
curl "$@" --http1.1 --max-time 3 --output /dev/null --dump-header "$work/headers" \
  -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
  -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: c21va2UtY2hlY2stMTc0IQ==' \
  "$https_base/ws" 2>/dev/null
code=$(sed -n '1s/^HTTP\/[0-9.]* \([0-9]*\).*/\1/p' "$work/headers")
expect_status "$code" 101 "WebSocket upgrade on $https_base/ws"

# AC5 and security RC9: health routes private, the reader read-only.
for path in /health /ready; do
  code=$(status "$https_base$path" "$@")
  expect_status "$code" 404 "GET $https_base$path"
  [ "$(header_count strict-transport-security)" = 1 ] || fail "HSTS missing on the $path 404"
done
code=$(status "$https_base/" "$@" --request POST --data x)
expect_status "$code" 403 "POST $https_base/"

# AC6: the HTTP redirect keeps path and query; the ACME path is not redirected.
code=$(status "$http_base/x?y=1" "$@")
expect_status "$code" 301 "GET $http_base/x?y=1"
location=$(sed -n 's/^[Ll]ocation: *\([^\r]*\).*/\1/p' "$work/headers")
[ "$location" = "https://$domain/x?y=1" ] || fail "redirect goes to the wrong place"
pass "redirect to https://$domain/x?y=1"
code=$(status "$http_base/.well-known/acme-challenge/smoke-check-missing" "$@")
expect_status "$code" 404 "GET $http_base/.well-known/acme-challenge/<missing>"

# The served certificate's expiry date.
expiry=$(curl "$@" --verbose --output /dev/null "$https_base/" 2>&1 |
  sed -n 's/^\*  *expire date: *//p' | head -n 1)
if [ -n "$expiry" ]; then
  printf 'info certificate notAfter: %s\n' "$expiry"
else
  printf 'info certificate notAfter: not shown by this curl\n'
fi

# Security RC2: the copied certificate and key, inside the nginx container.
if [ -n "${SMOKE_COMPOSE:-}" ]; then
  dir="/etc/nginx/certs/$domain"
  # shellcheck disable=SC2086 # SMOKE_COMPOSE is a command prefix.
  modes=$($SMOKE_COMPOSE exec -T nginx stat -c '%a %u %g' "$dir" "$dir/fullchain.pem" "$dir/privkey.pem") ||
    fail 'could not read the certificate modes in the nginx container'
  printf '%s\n' "$modes" | {
    read -r d
    read -r f
    read -r k
    [ "$d" = '750 0 101' ] || fail "certificate directory is '$d', expected '750 0 101'"
    [ "$f" = '440 0 101' ] || fail "fullchain.pem is '$f', expected '440 0 101'"
    [ "$k" = '440 0 101' ] || fail "privkey.pem is '$k', expected '440 0 101'"
  } || exit 1
  pass 'certificate directory 750 0 101, files 440 0 101'
fi

printf 'all checks passed for %s\n' "$domain"
