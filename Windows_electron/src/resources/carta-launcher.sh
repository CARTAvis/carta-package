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

# BEGIN casapath
# casacore reads CASAPATH as "<root> <arch>" split on whitespace, so a root
# containing a space (CARTA installed under a Windows user name with a space)
# loses the measures data in etc/data. Point it through a space-free symlink
# instead, named after the bundle path so different installs do not collide.
# If the link cannot be made, keep the original path: CARTA still runs.
casa_root="$bundle_path/etc"
case "$casa_root" in
  *[[:space:]]*)
    link_dir="${XDG_CACHE_HOME:-$HOME/.cache}/carta-desktop"
    link="$link_dir/casapath-$(printf '%s' "$casa_root" | cksum | cut -d ' ' -f 1)"
    if [ "$(readlink "$link" 2>/dev/null || true)" = "$casa_root" ] ||
      { mkdir -p "$link_dir" && ln -sfn "$casa_root" "$link"; } 2>/dev/null; then
      casa_root=$link
    fi
    ;;
esac
export CASAPATH="../../../../../$casa_root linux"
# END casapath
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
