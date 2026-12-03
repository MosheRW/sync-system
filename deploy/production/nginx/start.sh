#!/bin/sh
# Entrypoint of the nginx container in the production compose (#174,
# ADR 0033). Run as `/bin/sh /opt/sync-system/start.sh`.
#
# 1. Preflight: validate every env value that reaches an nginx template
#    (security RC1), then check that the TLS certificate and key for
#    SYNC_DOMAIN exist and are readable.
# 2. If the preflight fails, nginx is NOT started and the script does not
#    exit: it prints the reason every 5 minutes and waits, so the
#    healthcheck fails and the container shows as unhealthy (no restart
#    loop). `start.sh --check` runs only the preflight and exits 1 instead.
# 3. Otherwise it starts the certificate watcher and hands over to the
#    image's entrypoint, which renders the templates and runs nginx.
#
# Messages never print a rejected value (security RC7, N3); SYNC_DOMAIN is
# printed only after it has passed validation.

set -u

CERTS_BASE=/etc/nginx/certs
HOLD_SECONDS=300
DC='docker compose --env-file <env file> -f compose.production.yaml'

errors=''
reason=''

add_error() {
  errors="${errors}config error: $1
"
}

# A lowercase DNS name with at least one dot, labels of 1-63 characters
# that don't start or end with '-', at most 253 characters, and not an
# IPv4 address. `case` matches the whole value, so a newline or any other
# character outside [a-z0-9.-] is rejected.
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

# A decimal integer between $2 and $3, without a sign or leading zeros.
valid_int() {
  case "$1" in
    '' | *[!0-9]* | 0?*) return 1 ;;
  esac
  [ "${#1}" -le 6 ] || return 1
  [ "$1" -ge "$2" ] && [ "$1" -le "$3" ]
}

# nginx rate syntax: 1-999999 requests per second or per minute.
valid_rate() {
  case "$1" in
    *r/s | *r/m) ;;
    *) return 1 ;;
  esac
  n=${1%r/?}
  case "$n" in
    '' | *[!0-9]* | 0*) return 1 ;;
  esac
  [ "${#n}" -le 6 ]
}

# An unset or empty value falls back to the documented default.
default_if_empty() {
  eval "current=\${$1:-}"
  if [ -z "$current" ]; then
    eval "$1=\$2"
  fi
  export "$1"
}

check_env() {
  if [ -z "${SYNC_DOMAIN:-}" ]; then
    add_error 'SYNC_DOMAIN is not set (the public domain name, e.g. sync.example.org)'
  elif ! valid_domain "$SYNC_DOMAIN"; then
    add_error 'SYNC_DOMAIN must be a lowercase DNS name with at least one dot (e.g. sync.example.org), not an IP address'
  fi

  default_if_empty NGINX_WS_CONN_PER_IP 50
  default_if_empty NGINX_WS_RATE 60r/m
  default_if_empty NGINX_WS_BURST 50
  default_if_empty NGINX_HTTP_CONN_PER_IP 50
  default_if_empty NGINX_HTTP_RATE 20r/s
  default_if_empty NGINX_HTTP_BURST 200

  valid_int "$NGINX_WS_CONN_PER_IP" 1 100000 ||
    add_error 'NGINX_WS_CONN_PER_IP must be a whole number from 1 to 100000'
  valid_rate "$NGINX_WS_RATE" ||
    add_error 'NGINX_WS_RATE must look like 60r/m (a whole number, then r/s or r/m)'
  valid_int "$NGINX_WS_BURST" 0 100000 ||
    add_error 'NGINX_WS_BURST must be a whole number from 0 to 100000'
  valid_int "$NGINX_HTTP_CONN_PER_IP" 1 100000 ||
    add_error 'NGINX_HTTP_CONN_PER_IP must be a whole number from 1 to 100000'
  valid_rate "$NGINX_HTTP_RATE" ||
    add_error 'NGINX_HTTP_RATE must look like 20r/s (a whole number, then r/s or r/m)'
  valid_int "$NGINX_HTTP_BURST" 0 100000 ||
    add_error 'NGINX_HTTP_BURST must be a whole number from 0 to 100000'
}

check_certificate() {
  dir="$CERTS_BASE/$SYNC_DOMAIN"
  for file in fullchain.pem privkey.pem; do
    if [ ! -e "$dir/$file" ]; then
      reason="no TLS certificate for $SYNC_DOMAIN"
      return 1
    fi
  done
  for file in fullchain.pem privkey.pem; do
    if [ ! -r "$dir/$file" ]; then
      reason="the TLS certificate for $SYNC_DOMAIN exists but is not readable by uid 101 (expected 0440 root:101); re-run the bootstrap to re-copy it"
      return 1
    fi
  done
  return 0
}

preflight() {
  check_env
  if [ -n "$errors" ]; then
    return 1
  fi
  check_certificate
}

print_block() {
  {
    if [ -n "$errors" ]; then
      printf '%s' "$errors" | while IFS= read -r line; do
        printf 'sync-system nginx NOT STARTED: %s\n' "$line"
      done
      printf '  Fix the env file, then: %s up -d\n' "$DC"
    else
      printf 'sync-system nginx NOT STARTED: %s\n' "$reason"
      printf '  (expected %s/%s/fullchain.pem and privkey.pem)\n' "$CERTS_BASE" "$SYNC_DOMAIN"
      printf '  Get the certificate first (host port 80 must be free and reachable):\n'
      printf '    %s down\n' "$DC"
      printf '    %s run --rm --service-ports certbot-bootstrap\n' "$DC"
      printf '    %s up -d\n' "$DC"
    fi
    printf '  See docs/production.md, "First run".\n'
  } >&2
}

hold() {
  child=''
  # The image's stop signal is QUIT (nginx's graceful stop); TERM and INT
  # come from `docker kill` or a terminal.
  trap 'if [ -n "$child" ]; then kill "$child" 2>/dev/null; fi; exit 0' TERM INT QUIT
  while :; do
    print_block
    sleep "$HOLD_SECONDS" &
    child=$!
    wait "$child"
    child=''
  done
}

if [ "${1:-}" = '--check' ]; then
  if preflight; then
    exit 0
  fi
  print_block
  exit 1
fi

if ! preflight; then
  hold
fi

# Render only our names (security L4), into the tmpfs; nginx.conf includes
# exactly the two rendered files (security RC6).
export NGINX_ENVSUBST_TEMPLATE_DIR=/etc/nginx/templates
export NGINX_ENVSUBST_TEMPLATE_SUFFIX=.template
export NGINX_ENVSUBST_OUTPUT_DIR=/etc/nginx/rendered
export NGINX_ENVSUBST_FILTER='^(SYNC_DOMAIN|NGINX_(WS|HTTP)_(CONN_PER_IP|RATE|BURST))$'

/bin/sh /opt/sync-system/tls-watch.sh "$CERTS_BASE/$SYNC_DOMAIN" &

exec /docker-entrypoint.sh nginx -g 'daemon off;'
