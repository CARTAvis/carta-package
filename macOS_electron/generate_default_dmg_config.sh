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
FRONTEND_VERSION=v6.1.0-beta.1
BACKEND_VERSION=v6.1.0-beta.1

RELEASE=FALSE

# Release version for run_pack.sh. run_pack_arm64.sh ignores it: the app version is the
# version in carta-frontend's package.json
RELEASE_VERSION=v6.1.0-beta.1

NPM_FRONTEND=FALSE

# Set to TRUE if it is a beta release
BETA_RELEASE=TRUE

# for debug purposes
PREPARE_FRONTEND=FALSE
PREPARE_BACKEND=FALSE

CLEAN_FRONTEND=FALSE
CLEAN_BACKEND=FALSE

EOL

echo "Default dmg_config generated."
