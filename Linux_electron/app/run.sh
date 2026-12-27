#!/bin/bash
# Starts the packaged carta_backend with its own libraries and measures data

BIN="$(cd "$(dirname "${BASH_SOURCE[0]}")" >/dev/null && pwd)"

# casacore resolves %CASAROOT% against the folder it was built in, such as /root/carta-casacore/build, even when it is an
# absolute path. So climb to the root first. Extra ".." do no harm
export CASAPATH="../../../../../../../../$BIN/../etc linux"

if [[ "$1" != --help && "$1" != --version ]]; then
    "$BIN/casa_data_autoupdate"
fi

# Only the backend gets the packaged libraries. exec, so that a signal to this process reaches the backend
exec env LD_LIBRARY_PATH="$BIN/../lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" "$BIN/carta_backend" "$@"
