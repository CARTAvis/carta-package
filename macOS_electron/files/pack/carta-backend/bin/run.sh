#!/bin/bash

dirname=`dirname "$0"`

DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" >/dev/null && pwd )/../etc"

export CASAPATH="../../../../../$DIR linux"

if [ "$(uname)" == "Linux" ]; then
   export LD_LIBRARY_PATH=$dirname/../lib:$LD_LIBRARY_PATH
fi

# main.js passes the auth token in the CARTA_AUTH_TOKEN environment variable
#echo "base: "$1
#echo "port: "$2
#echo "extra: "${@:3}

$dirname/casa_data_autoupdate

# exec, so that the process which main.js started is the backend and receives its signals
exec "$dirname"/carta_backend "$1" --port="$2" --frontend_folder="$dirname"/../../ --no_browser "${@:3}" --enable_scripting
