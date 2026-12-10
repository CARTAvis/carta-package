#!/bin/bash
# This script generates a default dmg_config file for the macOS Electron packaging process.

cat > dmg_config <<EOL
#!/bin/bash

EMSDK_PATH=~/carta_build/emsdk
EMSDK_VERSION=4.0.6
NODE_VERSION=22
BIN_PATH=/usr/local/bin
PACKAGING_PATH=$(pwd)

# ARCH=$(arch)
ARCH=arm64
BACKGROUND_FIGURE=""

# Can be branch, tag or commit
FRONTEND_VERSION=v6.0.1
BACKEND_VERSION=v6.0.1

RELEASE=FALSE

# Release version, for naming the output
RELEASE_VERSION=6.0.1

NPM_FRONTEND=FALSE

# Set to TRUE if it is a beta release
BETA_RELEASE=TRUE

# for debug purposes
PREPARE_FRONTEND=TRUE
PREPARE_BACKEND=FALSE

CLEAN_FRONTEND=TRUE
CLEAN_BACKEND=FALSE

EOL

echo "Default dmg_config generated."
