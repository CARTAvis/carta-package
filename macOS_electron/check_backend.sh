#!/bin/bash
# Check a packaged carta-backend build folder (carta_backend + libs/ made by cp_libs.sh).
# Run on the build Mac after build_backend.sh and on the packaging Mac after unpacking.
#
# Usage: bash check_backend.sh <build dir> <BETA_RELEASE: TRUE|FALSE>

BUILD_DIR=$1
BETA=$2
EXE=${BUILD_DIR}/carta_backend
LIBDIR=${BUILD_DIR}/libs
status=0

fail() { echo "check_backend: $*"; status=1; }

if [ ! -x "${EXE}" ] || [ ! -d "${LIBDIR}" ] || [ -z "$(ls "${LIBDIR}")" ]; then
    echo "check_backend: ${BUILD_DIR} has no carta_backend + libs/"
    exit 1
fi
if [ "${BETA}" != "TRUE" ] && [ "${BETA}" != "FALSE" ]; then
    echo "check_backend: BETA_RELEASE must be TRUE or FALSE (got '${BETA}')"
    exit 1
fi

# 1. architecture
ARCHS=$(lipo -archs "${EXE}" 2>/dev/null)
[ "${ARCHS}" = "arm64" ] || fail "carta_backend architecture is '${ARCHS}', expected arm64"

# 2. user folder compiled in (-DCartaUserFolderPrefix): ~/.carta-beta for beta, ~/.carta otherwise
# (grep -c reads all of strings' output; grep -q would stop early and make strings fail to flush)
if [ "$(strings "${EXE}" | grep -cx '\.carta-beta')" -gt 0 ]; then
    USER_FOLDER=.carta-beta
else
    USER_FOLDER=.carta
fi
if [ "${BETA}" = "TRUE" ] && [ "${USER_FOLDER}" != ".carta-beta" ]; then
    fail "BETA_RELEASE=TRUE but carta_backend was built with user folder ${USER_FOLDER}"
elif [ "${BETA}" = "FALSE" ] && [ "${USER_FOLDER}" != ".carta" ]; then
    fail "BETA_RELEASE=FALSE but carta_backend was built with user folder ${USER_FOLDER}"
fi

# 3. library references: system libraries, or libs/ through @executable_path / @loader_path,
#    and every referenced libs/ file must be there
check_refs() {
    local bin=$1 own_id=$2 ref
    while read -r ref; do
        [ -z "${ref}" ] && continue
        [ "${ref}" = "${own_id}" ] && continue
        case "${ref}" in
            /usr/lib/*|/System/*) ;;
            @executable_path/../libs/*|@loader_path/../libs/*|@loader_path/*)
                [ -f "${LIBDIR}/$(basename "${ref}")" ] || fail "$(basename "${bin}") needs $(basename "${ref}"), missing in libs/" ;;
            *) fail "$(basename "${bin}") links to ${ref} (outside libs/)" ;;
        esac
    done < <(otool -L "${bin}" | tail -n +2 | awk '{print $1}')
}
check_refs "${EXE}" ""
for lib in "${LIBDIR}"/*.dylib; do
    check_refs "${lib}" "$(otool -D "${lib}" | tail -n +2)"
done

if [ ${status} -eq 0 ]; then
    echo "check_backend: OK (arm64, user folder ${USER_FOLDER}, $(ls "${LIBDIR}" | wc -l | tr -d ' ') libs)"
fi
exit ${status}
