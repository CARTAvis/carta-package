#!/bin/bash
# This script generates a default dmg_config file for the macOS Electron packaging process.

cat > dmg_config <<EOL
#!/bin/bash

EMSDK_PATH=~/carta_build/emsdk
EMSDK_VERSION=7.0.1
NODE_VERSION=24
BIN_PATH=/usr/local/bin
PACKAGING_PATH=$(pwd)

# ARCH=$(uname -m)
ARCH=arm64
BACKGROUND_FIGURE=""

# Can be branch, tag or commit
FRONTEND_VERSION=dev
BACKEND_VERSION=dev

# TRUE only for a stable release (with BETA_RELEASE=FALSE). The GitHub workflow sets RELEASE
# and BETA_RELEASE itself from its build_type input.
RELEASE=FALSE

# Not used by run_pack_arm64.sh: the app version is the version in carta-frontend's
# package.json
RELEASE_VERSION=v6.1.0-beta.1

NPM_FRONTEND=FALSE

# TRUE: CARTA-beta (dev builds and beta tags, with RELEASE=FALSE). FALSE: stable CARTA
BETA_RELEASE=TRUE

# for debug purposes
PREPARE_FRONTEND=TRUE
PREPARE_BACKEND=FALSE

CLEAN_FRONTEND=TRUE
CLEAN_BACKEND=FALSE

EOL

echo "Default dmg_config generated."
