#!/bin/sh
set -eu

if [ "$#" -lt 2 ]; then
  echo "usage: carta-launcher.sh <bundle> <base-directory> [backend args...]" >&2
  exit 64
fi

bundle_path=$1
base_directory=$2
shift 2

IFS= read -r CARTA_AUTH_TOKEN
if [ -z "$CARTA_AUTH_TOKEN" ]; then
  echo "CARTA auth token was not supplied on stdin" >&2
  exit 65
fi

backend_path="$bundle_path/bin/carta_backend"
frontend_path="$bundle_path/share/carta/frontend"

if [ ! -x "$backend_path" ]; then
  echo "CARTA backend is missing or not executable" >&2
  exit 66
fi

export CARTA_AUTH_TOKEN
export CASAPATH="../../../../../$bundle_path/etc linux"
export LD_LIBRARY_PATH="$bundle_path/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export NO_AT_BRIDGE=1
export GTK_MODULES=""
unset GIO_EXTRA_MODULES
export GIO_MODULE_DIR=""

setsid "$backend_path" "$base_directory" \
  --host=127.0.0.1 \
  --frontend_folder="$frontend_path" \
  --no_browser \
  --initial_timeout=30 \
  --exit_timeout=5 \
  --enable_scripting \
  "$@" &
backend_pid=$!

printf 'CARTA_BACKEND_PID=%s\n' "$backend_pid"

terminate_backend() {
  /bin/kill -TERM -- "-$backend_pid" 2>/dev/null || true
}

trap terminate_backend HUP INT TERM
set +e
wait "$backend_pid"
status=$?
set -e
exit "$status"
