#!/bin/bash
# Run inside Docker to build the CARTA AppImage.
set -e

. ${DOCKER_PACKAGING_PATH}/appimage_config

# Rewrite SSH GitHub URLs to HTTPS to avoid host key verification issues in Docker
git config --global url."https://github.com/".insteadOf "git@github.com:"

echo "Starting AppImage build process..."
echo "Backend release version: ${BACKEND_VERSION}"
echo "Frontend release version: ${FRONTEND_VERSION}"

if [ "${RELEASE}" = "TRUE" ]; then
    echo "Are versions correct? (y/n): "
    read -p "Are versions correct? (y/n): " confirm
    if [[ "$confirm" != "y" ]]; then
        echo "Exiting build process."
        exit 1
    fi

    echo "Is RELEASE_DATE: ${RELEASE_DATE} correct? (y/n): "
    read -p "Is RELEASE_DATE correct? (y/n): " date_confirm
    if [[ "$date_confirm" != "y" ]]; then
        echo "Exiting build process."
        exit 1 
    fi
fi

# Parameters check
if [ "${NPM_FRONTEND}" = "TRUE" ] && [ "${RELEASE}" = "FALSE" ]; then
    echo "NPM pre-build frontend is only for release version."
    echo "Set NPM_FRONTEND to FALSE if it is Auto App Assembler or test build."
    exit 1
fi

# insure folder CARTA does not exist
if [ -d ${DOCKER_PACKAGING_PATH}/CARTA ]; then
    echo "CARTA folder already exists. Removing it."
    rm -rf ${DOCKER_PACKAGING_PATH}/CARTA
fi

# Copy required files to CARTA folder
mkdir -p ${DOCKER_PACKAGING_PATH}/CARTA
cp ${DOCKER_PACKAGING_PATH}/AppRun ${DOCKER_PACKAGING_PATH}/CARTA
cp ${DOCKER_PACKAGING_PATH}/carta.desktop ${DOCKER_PACKAGING_PATH}/CARTA
cp ${DOCKER_PACKAGING_PATH}/carta.png ${DOCKER_PACKAGING_PATH}/CARTA
# check metainfo file exists
if [ ! -d ${DOCKER_PACKAGING_PATH}/CARTA/usr/share/metainfo ]; then
    mkdir -p ${DOCKER_PACKAGING_PATH}/CARTA/usr/share/metainfo
fi
cp ${DOCKER_PACKAGING_PATH}/org.carta.desktop.appdata.xml ${DOCKER_PACKAGING_PATH}/CARTA/usr/share/metainfo

if [ "$UPDATE_MEASURES_DATA" = "TRUE" ]; then
    echo "Updating Measures data..."
    if [ -d /usr/local/share/casacore/data ]; then
        echo "Removing existing Measures data..."
        rm -rf /usr/local/share/casacore/data
    fi
    mkdir -p /usr/local/share/casacore/data
    wget ftp://ftp.astron.nl/outgoing/Measures/WSRT_Measures.ztar
    tar -xzf WSRT_Measures.ztar
    cp -r geodetic /usr/local/share/casacore/data
    cp -r ephemerides /usr/local/share/casacore/data
    rm -rf WSRT_Measures.ztar geodetic ephemerides
fi


## prepare frontend ##
cd ${DOCKER_PACKAGING_PATH}

if [ "${PREPARE_FRONTEND}" = "TRUE" ]; then
    echo "Frontend release version: ${FRONTEND_VERSION}"
    echo "Preparing frontend..."

    # clean frontend
    if [ "${CLEAN_FRONTEND}" = "TRUE" ]; then
        echo "Cleaning frontend..."
        rm -rf ${DOCKER_PACKAGING_PATH}/package
    fi

    if [ "${NPM_FRONTEND}" = "TRUE" ]; then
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
        if ! command -v emcc &> /dev/null; then
            echo "emcc is not installed. Please install Emscripten SDK."
            # activate emsdk
            echo "Activating emsdk..."
            ${EMSDK_PATH}/emsdk install ${EMSDK_VERSION}
            ${EMSDK_PATH}/emsdk activate ${EMSDK_VERSION}
            source ${EMSDK_PATH}/emsdk_env.sh
        fi

        if [ ! -d /pack/package ]; then
            echo "Cloning carta-frontend repository..."
            git clone https://github.com/CARTAvis/carta-frontend.git package
            cd ${DOCKER_PACKAGING_PATH}/package
            git fetch --tags
            git checkout ${FRONTEND_VERSION}
            git submodule update --init --recursive
            npm install
            npm run build-libs
        else
            cd ${DOCKER_PACKAGING_PATH}/package
            git fetch --tags origin
            git reset --hard
            git clean -fd
            git checkout ${FRONTEND_VERSION}
            git submodule update --init --force
            npm install

            # disable for small modification, don't remove, just build
            # if [ -d ${DOCKER_PACKAGING_PATH}/package/build ]; then
            #     echo "Removing existing build directory..."
            #     rm -rf ${DOCKER_PACKAGING_PATH}/package/build
            #     mkdir -p ${DOCKER_PACKAGING_PATH}/package/build
            # fi
        fi

        # Emscripten 7 requires the C++ driver when linking C++ wrappers.
        for wrapper in build_ast_wrapper.sh build_gsl_wrapper.sh build_carta_computation.sh; do
            sed -i 's/^emcc /em++ /' "wasm_src/${wrapper}"
        done
        # Avoid Node.js imports in the browser and worker bundles.
        for wrapper in build_ast_wrapper.sh build_gsl_wrapper.sh build_carta_computation.sh build_zfp_wrapper.sh; do
            sed -i 's/^\(em++\|emcc\) /\1 -sENVIRONMENT=web,worker /' "wasm_src/${wrapper}"
        done
        npm run build
        for wrapper in ast_wrapper gsl_wrapper zfp_wrapper carta_computation; do
            if [ ! -f "public/static/js/${wrapper}.wasm" ]; then
                echo "Missing frontend WebAssembly module: ${wrapper}.wasm"
                exit 1
            fi
        done
    fi
    echo "Finished preparing frontend."
fi
## prepare frontend ##


## prepare backend and libs ##
cd ${DOCKER_PACKAGING_PATH}

if [ "${PREPARE_BACKEND}" = "TRUE" ]; then
    echo "Backend release version: ${BACKEND_VERSION}"
    echo "Preparing backend..."
    FOLDER_PREFIX=".carta"
    if [ "${BETA_RELEASE}" = "TRUE" ]; then
        FOLDER_PREFIX=".carta-beta"
    fi

    if [ ! -d /opt/carta-casacore ]; then
        echo "CARTA casacore root directory not found. Please install carta-casacore with floating CASAROOT first."
        exit 1
    fi

    # clean backend
    if [ "${CLEAN_BACKEND}" = "TRUE" ]; then
        echo "Cleaning backend..."  
        rm -rf ${DOCKER_PACKAGING_PATH}/carta-backend
    fi

    if [ ! -d ${DOCKER_PACKAGING_PATH}/carta-backend ]; then
        echo "Cloning carta-backend repository..."
        git clone https://github.com/CARTAvis/carta-backend.git
        cd ${DOCKER_PACKAGING_PATH}/carta-backend
        git fetch --tags origin
        git checkout ${BACKEND_VERSION}
        git submodule update --init
    else 
        cd ${DOCKER_PACKAGING_PATH}/carta-backend
        git fetch --tags origin
        git reset --hard
        git clean -fd
        git checkout ${BACKEND_VERSION}
        git submodule update --init --force
        
        # disable for small modification, don't remove, just build
        if [ -d ${DOCKER_PACKAGING_PATH}/carta-backend/build ]; then
            echo "Removing existing build directory..."
            rm -rf ${DOCKER_PACKAGING_PATH}/carta-backend/build
        fi
    fi

    if [ -n "${CARTA_ZARR_ROOT:-}" ]; then
        if [ ! -d "${CARTA_ZARR_ROOT}" ]; then
            echo "Missing carta-zarr installation: ${CARTA_ZARR_ROOT}. Rebuild using build_docker_image.sh."
            exit 1
        fi
        # Match the toolchain used to build carta-zarr and its dependencies.
        source /opt/rh/gcc-toolset-13/enable
        export CC=/opt/rh/gcc-toolset-13/root/usr/bin/gcc
        export CXX=/opt/rh/gcc-toolset-13/root/usr/bin/g++
    fi

    mkdir -p "${DOCKER_PACKAGING_PATH}/carta-backend/build"
    cd "${DOCKER_PACKAGING_PATH}/carta-backend/build"
    cmake .. -DCMAKE_BUILD_TYPE=RelWithDebInfo \
        -DCartaUserFolderPrefix="${FOLDER_PREFIX}" -DDEPLOYMENT_TYPE=appimage \
        -DCMAKE_PREFIX_PATH=/opt/cfitsio \
        -DCARTA_ZARR_ROOT="${CARTA_ZARR_ROOT:-/opt/carta-zarr}" \
        -DCMAKE_EXE_LINKER_FLAGS="-ldl -L/usr/lib64"
    make -j 16

    echo "Finished preparing backend and libs."
fi

# Always copy libraries and binary to CARTA folder
bash "${DOCKER_PACKAGING_PATH}/cp_libs.sh"
## prepare backend and libs ##

## AppImage packaging ##
cd ${DOCKER_PACKAGING_PATH}

# If it is a release, set the version to the release version, otherwise set it to the combination of backend and frontend versions
if [ "${RELEASE}" = "TRUE" ]; then
    VERSION=${RELEASE_VERSION}
    
    # Update org.carta.desktop.appdata.xml
    RELEASE_VERSION_MAJOR_MINOR=$(echo "$RELEASE_VERSION" | cut -d. -f1-2)
    RELEASE_VERSION_MAJOR_MINOR_DASH=$(echo "$RELEASE_VERSION_MAJOR_MINOR" | sed 's/\./-/')

    # Construct docs URL
    DOCS_URL="https://carta.readthedocs.io/en/${RELEASE_VERSION_MAJOR_MINOR}/appendix_a_version_history.html#version-${RELEASE_VERSION_MAJOR_MINOR_DASH}"

    if [ -f "$APPDATA_FILE" ]; then
        echo "Updating $APPDATA_FILE with version $RELEASE_VERSION and date $RELEASE_DATE"
        perl -i -pe "s|<release version=.* date=.*>|<release version=\\\"$RELEASE_VERSION\\\" date=\\\"$RELEASE_DATE\\\">|" "$APPDATA_FILE"
        perl -i -pe "s|<url>.*</url>|<url>$DOCS_URL</url>|" "$APPDATA_FILE"
    fi

else
    # VERSION="${FRONTEND_VERSION}-${BACKEND_VERSION}"
    VERSION="${APPIMAGE_VERSION_NAME:-6.1.0}"
fi

ARCH=$(uname -m)
if [ ${ARCH} = "arm64" ]; then
    ARCH="aarch64"
fi

APPIMAGE_VERSION=$(wget -q https://github.com/probonopd/go-appimage/releases/expanded_assets/continuous -O - | grep "appimagetool-.*-aarch64.AppImage" | head -n 1 | awk '{print $2}' | grep -o '[[:digit:]]\+' | head -n 1)

if [[ ! -f appimagetool-${APPIMAGE_VERSION}-${ARCH}.AppImage ]]; then
    rm -f appimagetool-*-${ARCH}.AppImage
    echo "appimagetool-${APPIMAGE_VERSION}-${ARCH}.AppImage not found. Downloading..."
    wget -c https://github.com/probonopd/go-appimage/releases/download/continuous/appimagetool-${APPIMAGE_VERSION}-${ARCH}.AppImage
fi

if [[ -f appimagetool-${APPIMAGE_VERSION}-${ARCH}.AppImage ]]; then
    chmod 755 appimagetool-${APPIMAGE_VERSION}-${ARCH}.AppImage
    APPIMAGE_EXTRACT_AND_RUN=1 ARCH=${ARCH} VERSION=${VERSION} ./appimagetool-${APPIMAGE_VERSION}-${ARCH}.AppImage CARTA
    echo "Output file: carta-${VERSION}-${ARCH}.AppImage"
fi

# Extract a unique Embedded Signature
if [[ -x carta-${VERSION}-${ARCH}.AppImage ]]; then
    ./carta-${VERSION}-${ARCH}.AppImage --appimage-signature > Embedded-Signature
fi
