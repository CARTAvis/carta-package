#!/bin/bash

export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh"  # This loads nvm
[ -s "$NVM_DIR/bash_completion" ] && \. "$NVM_DIR/bash_completion"  # This loads nvm bash_completion

source ./dmg_config

export PATH=$BIN_PATH:$PATH

# Check if nvm has the node version
if ! nvm ls "$NODE_VERSION" > /dev/null 2>&1; then
    nvm install "$NODE_VERSION"
fi
nvm use "$NODE_VERSION"

echo "Starting macOS Electron (${ARCH}) packaging..."
echo "Backend (branch, tag, or commit): ${BACKEND_VERSION}"
echo "Frontend (branch, tag, or commit): ${FRONTEND_VERSION}"

# Ask before a release build, except in CI (GitHub Actions sets CI=true): there the versions
# come from generate_default_dmg_config.sh of the branch the workflow runs on.
if [[ "${RELEASE}" == "TRUE" && "${CI}" != "true" ]]; then
    read -p "Are versions correct? (y/n): " confirm
    if [[ "$confirm" != "y" ]]; then
        echo "Exiting build process."
        exit 1
    fi
fi

# Beta builds are named CARTA-beta (CARTA-beta.app, separate bundle id, user data and
# updater cache) so they never replace or share state with the stable CARTA.app.
NAME=CARTA
APP_ID=cartavis.org
if [ "${BETA_RELEASE}" = "TRUE" ]; then
    NAME=CARTA-beta
    APP_ID=cartavis.org.beta
fi
YEAR=$(date +%Y)

# Parameters check 
if [[ "${NPM_FRONTEND}" = "TRUE" && "${RELEASE}" = "FALSE" ]]; then
    echo "NPM pre-build frontend is only for release version."
    echo "Set NPM_FRONTEND to FALSE if it is Auto App Assembler or test build."
    exit 1
fi

cd ${PACKAGING_PATH}

# clean carta dmg
rm -rf ${PACKAGING_PATH}/CARTA-*.dmg


## prepare some necessary files
if [ -d pack ]; then
    echo "Removing existing pack directory..."
    rm -rf pack
fi
mkdir pack
cp -r ${PACKAGING_PATH}/files/pack/* ${PACKAGING_PATH}/pack


# if there no ephemerides and geodetic in ${PACKAGING_PATH}/files/etc/data
if [ ! -d ${PACKAGING_PATH}/files/etc/data/ephemerides ] || [ ! -d ${PACKAGING_PATH}/files/etc/data/geodetic ] || [ "${UPDATE_MEASURES_DATA}" = "TRUE" ]; then
    echo "Downloading ephemerides and geodetic data..."
    # download and unpack in a temporary folder, so a failed download never leaves partial data
    # behind (the next run would take it as complete)
    MEASURES_TMP=$(mktemp -d) || exit 1
    if ! wget -nv -O ${MEASURES_TMP}/WSRT_Measures.ztar ftp://ftp.astron.nl/outgoing/Measures/WSRT_Measures.ztar \
        || ! tar -xf ${MEASURES_TMP}/WSRT_Measures.ztar -C ${MEASURES_TMP} \
        || [ ! -d ${MEASURES_TMP}/ephemerides ] || [ ! -d ${MEASURES_TMP}/geodetic ]; then
        echo "Failed to download or unpack the CASA measures data (WSRT_Measures.ztar)."
        rm -rf ${MEASURES_TMP}
        exit 1
    fi
    mkdir -p ${PACKAGING_PATH}/files/etc/data
    rm -rf ${PACKAGING_PATH}/files/etc/data/ephemerides ${PACKAGING_PATH}/files/etc/data/geodetic
    mv ${MEASURES_TMP}/ephemerides ${MEASURES_TMP}/geodetic ${PACKAGING_PATH}/files/etc/data/ || exit 1
    rm -rf ${MEASURES_TMP}
fi

cd ${PACKAGING_PATH}
cp -r ${PACKAGING_PATH}/files/etc ${PACKAGING_PATH}/pack/carta-backend/

# prepare frontend
if [ "${PREPARE_FRONTEND}" == "TRUE" ]; then

    # clean frontend
    if [ "${CLEAN_FRONTEND}" = "TRUE" ]; then
        echo "Cleaning frontend..."
        rm -rf ${PACKAGING_PATH}/package
    fi

    if [ "${NPM_FRONTEND}" = "TRUE" ]; then
        if [ -d ${PACKAGING_PATH}/package ]; then
            echo "Removing existing package directory..."
            rm -rf ${PACKAGING_PATH}/package
        fi

        ## see frontend version: https://www.npmjs.com/package/carta-frontend?activeTab=versions
        echo "Downloading carta-frontend version ${FRONTEND_VERSION}..."
        NPM_FRONTEND_VERSION=${FRONTEND_VERSION#v}
        wget https://registry.npmjs.org/carta-frontend/-/carta-frontend-${NPM_FRONTEND_VERSION}.tgz
        if [ $? -ne 0 ]; then
            echo "Failed to download carta-frontend version ${FRONTEND_VERSION}."
            exit 1
        fi

        if [ ! -f carta-frontend-${NPM_FRONTEND_VERSION}.tgz ]; then
            echo "Downloaded file not found. Please check the version."
            exit 1
        fi
        tar -xvf carta-frontend-${NPM_FRONTEND_VERSION}.tgz
        rm carta-frontend-${NPM_FRONTEND_VERSION}.tgz
    else
        (
            FRONTEND_IMAGE=carta/frontend-builder:emsdk-${EMSDK_VERSION}
            FRONTEND_DIR="${PACKAGING_PATH}/package"
            docker pull --platform linux/amd64 ${FRONTEND_IMAGE} || exit 1

            FRONTEND_OUTPUT=$(mktemp -d "${PACKAGING_PATH}/frontend-output.XXXXXX") || exit 1
            FRONTEND_CONTAINER=
            trap 'if [ -n "$FRONTEND_CONTAINER" ]; then docker rm -f "$FRONTEND_CONTAINER" >/dev/null; fi; rm -rf "$FRONTEND_OUTPUT"' EXIT

            echo "Building frontend ${FRONTEND_VERSION} in ${FRONTEND_IMAGE}..."
            FRONTEND_CONTAINER=$(docker create --platform linux/amd64 \
                --env "FRONTEND_VERSION=$FRONTEND_VERSION" --env "NODE_VERSION=$NODE_VERSION" \
                "$FRONTEND_IMAGE" bash -e -o pipefail -c '
                    workspace=$(mktemp -d)
                    cd "$workspace"
                    git clone https://github.com/CARTAvis/carta-frontend.git .
                    git checkout "$FRONTEND_VERSION"
                    git submodule update --init --recursive

                    cp -a /opt/carta/wasm_libs/built ./wasm_libs/
                    mkdir -p ./wasm_libs/zstd/build
                    cp /opt/carta/wasm_libs/zstd/build/standalone_zstd.a ./wasm_libs/zstd/build/

                    source /emsdk/emsdk_env.sh
                    node_path=$(find /usr/local/n/versions/node -name node \
                        \( -path "*/${NODE_VERSION#v}.*/bin/node" -o \
                           -path "*/${NODE_VERSION#v}/bin/node" \) -print -quit)
                    if [ -z "$node_path" ]; then
                        echo "Node ${NODE_VERSION} is unavailable in the frontend builder image" >&2
                        exit 1
                    fi
                    export PATH="$(dirname "$node_path"):$PATH"
                    # keep package.json: its version is the version of the app
                    cp package.json /tmp/carta-frontend-package.json
                    npm install
                    npm run build
                    test -s build/index.html
                    mv build /tmp/carta-frontend-build
                ') || exit 1
            docker start -a "$FRONTEND_CONTAINER" || exit 1
            [ "$(docker wait "$FRONTEND_CONTAINER")" = "0" ] || exit 1
            docker cp "$FRONTEND_CONTAINER:/tmp/carta-frontend-build" "$FRONTEND_OUTPUT/build" || exit 1
            docker cp "$FRONTEND_CONTAINER:/tmp/carta-frontend-package.json" "$FRONTEND_OUTPUT/package.json" || exit 1

            mkdir -p "$FRONTEND_DIR" || exit 1
            rm -rf "$FRONTEND_DIR/build" || exit 1
            mv "$FRONTEND_OUTPUT/build" "$FRONTEND_DIR/build" || exit 1
            mv "$FRONTEND_OUTPUT/package.json" "$FRONTEND_DIR/package.json" || exit 1
        ) || exit 1
    fi

fi
cp -r ${PACKAGING_PATH}/package/build/* ${PACKAGING_PATH}/pack

# The app version is always the version in carta-frontend's package.json (the one the frontend
# shows), not RELEASE_VERSION from dmg_config.
FRONTEND_PACKAGE_JSON=${PACKAGING_PATH}/package/package.json
RELEASE_VERSION=$(jq -r '.version // empty' ${FRONTEND_PACKAGE_JSON} 2>/dev/null)
if [ -z "${RELEASE_VERSION}" ]; then
    echo "No version found in ${FRONTEND_PACKAGE_JSON}."
    exit 1
fi
echo "App version (carta-frontend package.json): ${RELEASE_VERSION}"

# set name, version, app id and description in the packaged package.json
jq --arg name "$NAME" --arg version "$RELEASE_VERSION" --arg appid "$APP_ID" --arg year "$YEAR" \
    '.name = $name | .version = $version | .build.appId = $appid | .description = "\($year) CARTA Desktop"' \
    ${PACKAGING_PATH}/pack/package.json > ${PACKAGING_PATH}/pack/package.json.tmp \
    && mv ${PACKAGING_PATH}/pack/package.json.tmp ${PACKAGING_PATH}/pack/package.json || exit 1

# The frontend build ships config = {}, which overwrites files/pack/config copied above.
# Without apiAddress the frontend keeps preferences, layouts, snippets and workspaces in the
# browser's localStorage instead of asking the backend to write ~/.carta(-beta)/config/*.json.
cp ${PACKAGING_PATH}/files/pack/config ${PACKAGING_PATH}/pack/config
if ! grep -q '"apiAddress"' ${PACKAGING_PATH}/pack/config; then
    echo "pack/config has no apiAddress: user data would not be saved by the backend"
    exit 1
fi
echo "Frontend runtime config: $(cat ${PACKAGING_PATH}/pack/config)"

cd ${PACKAGING_PATH}
# User settings folder: CARTA uses ~/.carta, CARTA-beta uses ~/.carta-beta.
# It is compiled into carta_backend (-DCartaUserFolderPrefix), so the backend must match.
FOLDER_PREFIX=".carta"
IS_BETA_BUILD=false
if [ "${BETA_RELEASE}" == "TRUE" ]; then
    FOLDER_PREFIX=".carta-beta"
    IS_BETA_BUILD=true
fi

# main.js picks the user folder (~/.carta or ~/.carta-beta), the beta update channel
# and the CARTA.app guard from isBetaBuild, not from the app name: set it from BETA_RELEASE
# in the packaged copy so it always matches the backend's FOLDER_PREFIX.
sed -i '' "s/^const isBetaBuild = .*/const isBetaBuild = ${IS_BETA_BUILD}; \/\/ set by run_pack_arm64.sh (BETA_RELEASE=${BETA_RELEASE})/" ${PACKAGING_PATH}/pack/main.js
if ! grep -q "^const isBetaBuild = ${IS_BETA_BUILD};" ${PACKAGING_PATH}/pack/main.js; then
    echo "Failed to set isBetaBuild in pack/main.js"
    exit 1
fi
echo "main.js: isBetaBuild=${IS_BETA_BUILD} (user folder ${FOLDER_PREFIX})"

# casa_data_autoupdate reads ~/$CARTA_USER_FOLDER/config/preferences.json. main.js sets
# CARTA_USER_FOLDER, but carta.sh run from the command line doesn't: make the packaged
# copy default to this build's user folder.
CASA_AUTOUPDATE=${PACKAGING_PATH}/pack/carta-backend/bin/casa_data_autoupdate
sed -i '' "s/\${CARTA_USER_FOLDER:-[^}]*}/\${CARTA_USER_FOLDER:-${FOLDER_PREFIX}}/" ${CASA_AUTOUPDATE}
if ! grep -qF "\${CARTA_USER_FOLDER:-${FOLDER_PREFIX}}" ${CASA_AUTOUPDATE}; then
    echo "Failed to set the default user folder in casa_data_autoupdate"
    exit 1
fi

# Backend used for the package: the one built below when PREPARE_BACKEND=TRUE,
# otherwise the prebuilt one in carta-backend-arm64 (e.g. from build_backend.sh).
BACKEND_BUILD_DIR=${PACKAGING_PATH}/carta-backend-arm64/build

# prepare backend
if [ "${PREPARE_BACKEND}" == "TRUE" ]; then
    echo "Backend (branch, tag, or commit): ${BACKEND_VERSION}"
    echo "Preparing backend (user folder ${FOLDER_PREFIX})..."

    if [ ! -d /opt/casaroot-carta-casacore ]; then
        echo "CARTA casacore root directory not found. Please install carta-casacore with floating CASAROOT first."
        exit 1
    fi

    # clean backend
    if [ "${CLEAN_BACKEND}" = "TRUE" ]; then
        echo "Cleaning backend..."  
        rm -rf ${PACKAGING_PATH}/carta-backend
    fi

    if [ ! -d ${PACKAGING_PATH}/carta-backend ]; then
        echo "Cloning carta-backend repository..."
        git clone https://github.com/CARTAvis/carta-backend.git || exit 1
        cd ${PACKAGING_PATH}/carta-backend
        git checkout ${BACKEND_VERSION} || exit 1
        git submodule update --init
    else 
        cd ${PACKAGING_PATH}/carta-backend
        # fetch first, and move a branch (e.g. dev) to its latest origin commit
        git fetch --tags --force origin || exit 1
        if git show-ref --verify --quiet "refs/remotes/origin/${BACKEND_VERSION}"; then
            git checkout -B ${BACKEND_VERSION} origin/${BACKEND_VERSION} || exit 1
        else
            git checkout ${BACKEND_VERSION} || exit 1
        fi
        git submodule update

        if [ -d ${PACKAGING_PATH}/carta-backend/build ]; then
            echo "Removing existing build directory..."
            rm -rf ${PACKAGING_PATH}/carta-backend/build
        fi
    fi

    mkdir -p ${PACKAGING_PATH}/carta-backend/build
    cd ${PACKAGING_PATH}/carta-backend/build
    cmake .. -DCMAKE_BUILD_TYPE=RelWithDebInfo -DCARTA_CASACORE_ROOT=/opt/casaroot-carta-casacore -DCartaUserFolderPrefix=${FOLDER_PREFIX} -DDEPLOYMENT_TYPE=electron
    make -j 4 || exit 1

    echo "Copying backend libraries..."
    sh ${PACKAGING_PATH}/cp_libs.sh ${PACKAGING_PATH}/carta-backend/build || exit 1
    BACKEND_BUILD_DIR=${PACKAGING_PATH}/carta-backend/build
fi

# Prebuilt backend (PREPARE_BACKEND=FALSE): carta-backend-arm64.tar.gz made on the arm64 build Mac
# (see build_dev_electron.yml) with carta-backend/build/{carta_backend,libs/,build-info.txt} and a
# carta-backend-arm64.tar.gz.sha256 next to it.
# Both are fetched with scp when CARTA_ELECTRON_REMOTE (user@host or ssh alias) and
# CARTA_ELECTRON_REMOTE_DIR (folder of the tarball) are set, e.g. in the GitHub runner's .env;
# otherwise a carta-backend-arm64.tar.gz already in ${PACKAGING_PATH} is used.
# The archive holds carta-backend/build/..., unpacked here as carta-backend-arm64/build/...
if [ "${PREPARE_BACKEND}" != "TRUE" ]; then
    BACKEND_TARBALL=${PACKAGING_PATH}/carta-backend-arm64.tar.gz
    if [ -n "${CARTA_ELECTRON_REMOTE}" ] && [ -n "${CARTA_ELECTRON_REMOTE_DIR}" ]; then
        echo "Fetching carta-backend-arm64.tar.gz from the build Mac..."
        rm -f ${BACKEND_TARBALL} ${BACKEND_TARBALL}.sha256
        scp -q -o BatchMode=yes "${CARTA_ELECTRON_REMOTE}:${CARTA_ELECTRON_REMOTE_DIR}/carta-backend-arm64.tar.gz" ${BACKEND_TARBALL} || exit 1
        scp -q -o BatchMode=yes "${CARTA_ELECTRON_REMOTE}:${CARTA_ELECTRON_REMOTE_DIR}/carta-backend-arm64.tar.gz.sha256" ${BACKEND_TARBALL}.sha256 || exit 1
    fi
    if [ -f ${BACKEND_TARBALL} ]; then
        if [ -f ${BACKEND_TARBALL}.sha256 ]; then
            (cd ${PACKAGING_PATH} && shasum -a 256 -c carta-backend-arm64.tar.gz.sha256) || {
                echo "carta-backend-arm64.tar.gz does not match carta-backend-arm64.tar.gz.sha256."
                exit 1
            }
        fi
        echo "Unpacking ${BACKEND_TARBALL} into carta-backend-arm64..."
        rm -rf ${PACKAGING_PATH}/carta-backend-arm64
        mkdir -p ${PACKAGING_PATH}/carta-backend-arm64
        tar -xzf ${BACKEND_TARBALL} -C ${PACKAGING_PATH}/carta-backend-arm64 --strip-components=1 || exit 1
    fi
    if [ -f ${BACKEND_BUILD_DIR}/build-info.txt ]; then
        echo "=== carta-backend build-info.txt ==="
        cat ${BACKEND_BUILD_DIR}/build-info.txt
    fi
    # arm64, user folder matching BETA_RELEASE, every non-system library in libs/
    bash ${PACKAGING_PATH}/check_backend.sh ${BACKEND_BUILD_DIR} ${BETA_RELEASE} || exit 1
fi

echo "Copying backend from ${BACKEND_BUILD_DIR} (user folder ${FOLDER_PREFIX})..."
rm -rf ${PACKAGING_PATH}/pack/carta-backend/libs
cp -r ${BACKEND_BUILD_DIR}/libs ${PACKAGING_PATH}/pack/carta-backend/
cp -r ${BACKEND_BUILD_DIR}/carta_backend ${PACKAGING_PATH}/pack/carta-backend/bin


echo "Running Apple notarization..."
cd ${PACKAGING_PATH}
sh ./pack_n_notarize_key.sh || exit 1

# rename dmg / zip files and update the update manifests to match
cd ${PACKAGING_PATH}/pack/dist

SUFFIX=""
if [ $ARCH == "arm64" ]; then
    SUFFIX="-$ARCH"
fi
# electron-builder normalizes the version with semver, dropping a leading "v"
# (v6.1.0-beta.1 -> 6.1.0-beta.1), so strip it here to match the output file name.
SRC_BASE=${NAME}-${RELEASE_VERSION#v}${SUFFIX}
if [ $RELEASE = "TRUE" ]; then
    OUT_BASE=${NAME}-$ARCH
else
    # a branch name like posh/cd_electron would put "/" in the file name: keep only the part
    # after the last "/" (CARTA-cd_electron-arm64.dmg)
    OUT_BASE=CARTA-${FRONTEND_VERSION##*/}-$ARCH
fi

# escape a file name for use as a literal in a sed regex
sed_escape() { printf '%s' "$1" | sed 's/[][\.*^$/]/\\&/g'; }

if [ -f ./${SRC_BASE}.dmg ]; then
    echo "${NAME} dmg found"
    # rename dmg, zip and their blockmaps (the updater fetches <url>.blockmap)
    for pair in "${SRC_BASE}.dmg:${OUT_BASE}.dmg" "${SRC_BASE}-mac.zip:${OUT_BASE}-mac.zip"; do
        OLD=${pair%%:*}
        NEW=${pair#*:}
        if [ -f "$OLD" ]; then
            mv "$OLD" "$NEW" || exit 1
            echo "Output file: $NEW"
        fi
        if [ -f "$OLD.blockmap" ]; then
            mv "$OLD.blockmap" "$NEW.blockmap" || exit 1
        fi
        # file names in latest-mac.yml (url: and path:) must match the uploaded assets;
        # sha512/size are unchanged because only the names change
        if [ -f latest-mac.yml ]; then
            sed -i '' "s/$(sed_escape "$OLD")/$(sed_escape "$NEW")/g" latest-mac.yml
        fi
    done
else
    echo "${NAME} dmg not found (expected ${SRC_BASE}.dmg). Please check the build process."
    ls
    exit 1
fi

# CARTA-beta reads beta-mac.yml (see autoUpdater.channel in main.js). electron-builder only
# writes latest-mac.yml, so provide the same (renamed) content as beta-mac.yml for the release.
if [ "${BETA_RELEASE}" = "TRUE" ] && [ -f latest-mac.yml ]; then
    cp latest-mac.yml beta-mac.yml
    echo "Created beta-mac.yml: upload it to the GitHub pre-release together with latest-mac.yml, the -mac.zip and the .dmg"
fi
