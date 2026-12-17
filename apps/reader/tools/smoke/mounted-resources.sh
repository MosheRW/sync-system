#!/usr/bin/env bash
# Container smoke of the host-mounted folder (#177, ADR 0035, security S4).
# Runs the reader image the way production does (read-only root, no
# capabilities, USER node, 256 MiB memory) with a folder mounted :ro, and
# checks /health, the injected library, the served bytes, the CSP, the logs,
# symlinks (files, folders, and books/ or fonts/ themselves) and a FIFO, and
# the memory peak of a worst-case folder.
#
#   bash apps/reader/tools/smoke/mounted-resources.sh            # builds the image
#   IMAGE=reader:test bash apps/reader/tools/smoke/mounted-resources.sh
#
# Needs docker and curl (Git Bash works). Exits non-zero on the first
# failed check.
#
# The bind-mounted folder is made under SMOKE_TMP, by default
# apps/reader/tools/smoke/.work/ (git-ignored), not under the system temp
# folder: Docker Desktop on Windows can hang forever on a bind mount from
# %TEMP%. Each `docker run` is also cut after RUN_TIMEOUT seconds (60), so
# a hang fails the smoke instead of blocking it. Prints the peak memory, which must stay under MAX_PEAK_MIB
# (Gate 2 Q3: 64 MiB of books measured 207 MiB, so the budget is 32 MiB).
set -euo pipefail

# Git Bash: never rewrite the in-container paths given to docker.
dk() { MSYS_NO_PATHCONV=1 docker "$@"; }

here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../../.." && pwd)"
reader="$root/apps/reader"
MAX_PEAK_MIB="${MAX_PEAK_MIB:-200}"
RUN_TIMEOUT="${RUN_TIMEOUT:-60}"
SMOKE_TMP="${SMOKE_TMP:-$here/.work}"

if [ -z "${IMAGE:-}" ]; then
  IMAGE=reader-smoke:177
  # Git Bash: dk turns path conversion off, so hand docker Windows paths.
  if command -v cygpath >/dev/null; then
    dk build -f "$(cygpath -m "$reader/Dockerfile")" -t "$IMAGE" "$(cygpath -m "$root")"
  else
    dk build -f "$reader/Dockerfile" -t "$IMAGE" "$root"
  fi
fi

mkdir -p "$SMOKE_TMP"
work="$(mktemp -d "$SMOKE_TMP/run.XXXXXX")"
tag="reader-smoke-177-$$"
# Containers and volumes are found by name at exit (start runs in a subshell).
cleanup() {
  local ids
  ids="$(docker ps -aq --filter "name=$tag" 2>/dev/null || true)"
  [ -z "$ids" ] || docker rm -f $ids >/dev/null 2>&1 || true
  ids="$(docker volume ls -q --filter "name=$tag" 2>/dev/null || true)"
  [ -z "$ids" ] || docker volume rm -f $ids >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

fail() {
  echo "FAIL: $*" >&2
  exit 1
}
ok() { echo "ok: $*"; }
hostpath() { if command -v cygpath >/dev/null; then cygpath -w "$1"; else printf '%s' "$1"; fi; }

# `docker run` cut after RUN_TIMEOUT seconds (when `timeout` exists), so a
# hanging bind mount fails instead of blocking the smoke.
dk_run() {
  if command -v timeout >/dev/null; then
    MSYS_NO_PATHCONV=1 timeout "$RUN_TIMEOUT" docker run "$@"
  else
    dk run "$@"
  fi
}

# Creates a container like production (read-only root, no capabilities,
# USER node, 256 MiB). Docker Desktop on Windows sometimes drops the first
# create of a fresh bind-mount folder (EOF) or hangs on it (cut by
# RUN_TIMEOUT): try three times before giving up.
run_prod() {
  local name="$1"
  shift
  local attempt
  for attempt in 1 2 3; do
    if dk_run -d --name "$name" --read-only --cap-drop ALL --security-opt no-new-privileges \
      --user node --memory 256m --memory-swap 256m -p 127.0.0.1::8080 "$@" "$IMAGE" >/dev/null; then
      return 0
    fi
    dk rm -f "$name" >/dev/null 2>&1 || true
    [ "$attempt" -lt 3 ] || fail "cannot start $name (docker run failed or took over ${RUN_TIMEOUT}s)"
    sleep 2
  done
}

# Starts the image like production and waits for /health; prints the port.
start() {
  local name="$1" wait="$2"
  shift 2
  run_prod "$name" "$@"
  local port
  port="$(dk port "$name" 8080/tcp | head -n1 | sed 's/.*://')"
  for _ in $(seq 1 "$wait"); do
    if curl -fsS "http://127.0.0.1:$port/health" >/dev/null 2>&1; then
      echo "$port"
      return 0
    fi
    if [ "$(dk inspect -f '{{.State.Running}}' "$name")" != true ]; then
      dk logs "$name" >&2 || true
      fail "$name exited"
    fi
    sleep 1
  done
  dk logs "$name" >&2 || true
  fail "$name did not answer /health within ${wait}s"
}

csp() { curl -fsS -D - -o "$work/page.html" "http://127.0.0.1:$1/" | tr -d '\r' | grep -i '^content-security-policy:'; }

# Starts the image like production and expects it to exit 1 with exactly
# the line `expected` in its logs.
start_fails() {
  local name="$1" expected="$2"
  shift 2
  run_prod "$name" "$@"
  for _ in $(seq 1 30); do
    [ "$(dk inspect -f '{{.State.Running}}' "$name")" = true ] || break
    sleep 1
  done
  [ "$(dk inspect -f '{{.State.Running}}' "$name")" != true ] || fail "$name is still running"
  local code logs
  code="$(dk inspect -f '{{.State.ExitCode}}' "$name")"
  logs="$(dk logs "$name" 2>&1)"
  [ "$code" = 1 ] || fail "$name exited with $code, not 1: $logs"
  [ "$logs" = "$expected" ] || fail "$name logs: $logs"
}

# A volume filled by a throw-away container of the image (root, so it may write).
fill_volume() {
  local volume="$1" script="$2"
  dk volume create "$volume" >/dev/null
  dk_run --rm --user root -v "$volume:/w" --entrypoint sh "$IMAGE" -c "$script"
}

# 1. Baseline: no mount. The page and CSP of every release before #177.
base_port="$(start "$tag-base" 30)"
base_csp="$(csp "$base_port")"
base_health="$(curl -fsS "http://127.0.0.1:$base_port/health")"
case "$base_health" in *resources*) fail "/health without a mount has resources: $base_health" ;; esac
ok "no mount: /health $base_health"
base_hwm_kib="$(dk exec "$tag-base" sh -c "grep VmHWM /proc/1/status" | awk '{print $2}')"
echo "no mount: peak RSS of the reader process (VmHWM): $((base_hwm_kib / 1024)) MiB"

# 2. The fixture, bind-mounted read-only.
mkdir -p "$work/res/fonts"
cp -R "$here/fixture/books" "$work/res/"
cp "$reader/fonts/noto-serif-hebrew/noto-serif-hebrew-400-latin.woff2" "$work/res/fonts/Smoke_Serif.woff2"
chmod -R a+rX "$work/res"
port="$(start "$tag-mount" 30 -v "$(hostpath "$work/res"):/resources:ro" -e READER_FONT_READING="Smoke Serif")"
health="$(curl -fsS "http://127.0.0.1:$port/health")"
expected='"resources":{"mode":"add","books":{"loaded":2,"rejected":1},"fonts":{"loaded":1,"rejected":0}}'
case "$health" in *"$expected"*) ok "/health $health" ;; *) fail "/health: $health" ;; esac
html="$(curl -fsS "http://127.0.0.1:$port/library")"
case "$html" in *'id="reader-library"'*) ;; *) fail "no #reader-library block" ;; esac
for id in smoke/v1 smoke/v2; do
  file="$(printf '%s' "$html" | grep -o "\"contentId\":\"$id\"[^}]*\"file\":\"[0-9a-f]\{32\}\"" | grep -o '[0-9a-f]\{32\}' | tail -n1)"
  [ -n "$file" ] || fail "$id is not in the library block"
  curl -fsS "http://127.0.0.1:$port/assets/books/$file.json" -o "$work/served.json"
  cmp -s "$work/served.json" "$here/fixture/books/$id.json" || fail "$id: served bytes differ"
  ok "$id listed and served byte-identical at /assets/books/$file.json"
done
[ "$(csp "$port")" = "$base_csp" ] || fail "the CSP changed with a mount"
ok "CSP unchanged"
css_path="$(printf '%s' "$html" | grep -o '/assets/fonts/fonts-[0-9a-f]\{16\}\.css' | head -n1)"
css="$(curl -fsS "http://127.0.0.1:$port$css_path")"
case "$css" in *'--font-reading: "Smoke Serif"'*) ok "mounted font used for reading" ;; *) fail "role not applied" ;; esac
font_path="$(printf '%s' "$css" | grep -o '/assets/fonts/mounted-400-[0-9a-f]\{32\}\.woff2' | head -n1)"
curl -fsS "http://127.0.0.1:$port$font_path" -o "$work/served.woff2"
cmp -s "$work/served.woff2" "$work/res/fonts/Smoke_Serif.woff2" || fail "served font differs"
ok "mounted font served at $font_path"
dk logs "$tag-mount" 2>&1 | grep -q '^Resources: books/smoke/invalid.json skipped: ' ||
  fail "the invalid book is not in the log"
ok "invalid book reported in the log"

# 3. Symlinks (refused, F2) and a FIFO (never blocks), from a volume.
fill_volume "$tag-links" 'mkdir -p /w/books/smoke /w/fonts &&
  ln -s /etc/hostname /w/books/smoke/escape.json &&
  ln -s /app /w/books/app &&
  ln -s ../../.. /w/books/smoke/up.json &&
  mkfifo /w/books/smoke/pipe.json &&
  chmod -R a+rX /w'
port="$(start "$tag-links" 30 -v "$tag-links:/resources:ro")"
logs="$(dk logs "$tag-links" 2>&1)"
for line in \
  'Resources: books/app skipped: symlink not allowed' \
  'Resources: books/smoke/escape.json skipped: symlink not allowed' \
  'Resources: books/smoke/up.json skipped: symlink not allowed' \
  'Resources: books/smoke/pipe.json skipped: not a regular file'; do
  printf '%s\n' "$logs" | grep -qxF "$line" || fail "missing log line: $line"
done
ok "symlinks refused and the FIFO skipped without blocking"

# 3b. books/ or fonts/ itself a symlink (out of the folder, or to a folder
# inside it): refused as a whole, a Startup error with no file data.
subfolder_error='Startup error: READER_RESOURCES_DIR books/ or fonts/ is not a readable folder'
fill_volume "$tag-sub-books" 'ln -s /app /w/books && mkdir /w/fonts && chmod -R a+rX /w'
start_fails "$tag-sub-books" "$subfolder_error" -v "$tag-sub-books:/resources:ro"
ok "books/ as a symlink out of the folder: Startup error"
fill_volume "$tag-sub-fonts" 'mkdir -p /w/books /w/real && ln -s real /w/fonts && chmod -R a+rX /w'
start_fails "$tag-sub-fonts" "$subfolder_error" -v "$tag-sub-fonts:/resources:ro"
ok "fonts/ as a symlink inside the folder: Startup error"

# 4. Memory (S4): a 5 MiB invalid file of tiny objects read first, then
# books of 1-character blocks past the books budget, and 8 x 2 MiB fonts.
fill_volume "$tag-mem" "node -e '
const fs = require(\"fs\");
const CAP = 5242880 - 64;
fs.mkdirSync(\"/w/books/mem\", { recursive: true });
fs.mkdirSync(\"/w/fonts\", { recursive: true });
let bad = \"[\";
while (bad.length < CAP - 16) bad += \"{\\\"a\\\":1},\";
fs.writeFileSync(\"/w/books/mem/a-invalid.json\", bad + \"{\\\"a\\\":1}]\");
const page = \"{\\\"blocks\\\":[\" + Array(1000).fill(\"{\\\"text\\\":\\\"a\\\"}\").join(\",\") + \"]}\";
for (let i = 0; i < 13; i += 1) {
  const id = \"mem/b\" + String(i).padStart(2, \"0\");
  let body = \"{\\\"schemaVersion\\\":1,\\\"contentId\\\":\\\"\" + id + \"\\\",\\\"title\\\":\\\"\" + \"T\".repeat(200) + \"\\\",\\\"pages\\\":[\";
  for (let n = 0; body.length + page.length + 3 < CAP && n < 5000; n += 1) body += (n ? \",\" : \"\") + page;
  fs.writeFileSync(\"/w/books/\" + id + \".json\", body + \"]}\");
}
for (let i = 0; i < 8; i += 1) {
  const b = Buffer.alloc(2097152);
  b.write(\"wOF2\", 0, \"latin1\"); b.writeUInt32BE(0x10000, 4); b.writeUInt32BE(b.length, 8);
  b.writeUInt16BE(1, 12); b.writeUInt32BE(i, 20);
  fs.writeFileSync(\"/w/fonts/Mem_Font_\" + String.fromCharCode(65 + i) + \".woff2\", b);
}' && chmod -R a+rX /w"
start_s="$(date +%s)"
port="$(start "$tag-mem" 180 -v "$tag-mem:/resources:ro")"
echo "memory fixture: healthy after $(($(date +%s) - start_s))s"
curl -fsS "http://127.0.0.1:$port/health"
echo
hwm_kib="$(dk exec "$tag-mem" sh -c "grep VmHWM /proc/1/status" | awk '{print $2}')"
peak="$(dk exec "$tag-mem" sh -c 'cat /sys/fs/cgroup/memory.peak 2>/dev/null || echo unknown')"
dk stats --no-stream --format 'docker stats: {{.MemUsage}}' "$tag-mem"
dk logs "$tag-mem" 2>&1 | grep '^Resources: ' | tail -n 4
hwm_mib=$((hwm_kib / 1024))
echo "process VmHWM (includes shared, file-backed pages such as the node binary): ${hwm_mib} MiB"
# The gate is the container's cgroup peak: what --memory 256m (the OOM
# killer) counts. VmHWM is printed for the record; without cgroup v2's
# memory.peak it is the gate instead.
if [ "$peak" = unknown ]; then
  peak_mib="$hwm_mib"
  echo "no cgroup memory.peak: gating on VmHWM"
else
  peak_mib=$((peak / 1048576))
fi
echo "cgroup memory.peak: ${peak_mib} MiB (limit 256 MiB, gate ${MAX_PEAK_MIB} MiB)"
[ "$peak_mib" -lt "$MAX_PEAK_MIB" ] || fail "peak ${peak_mib} MiB is not under ${MAX_PEAK_MIB} MiB"
ok "worst-case folder under --memory 256m: healthy, peak ${peak_mib} MiB"
echo "PASS"
