#!/bin/bash
# Same as pack_n_notarize.sh, but no secrets are kept in this file: they are read from the
# macOS login keychain.
#
# One-time setup on the build machine (each command prompts for the secret, so it does not
# end up in the shell history):
#
#   1. Notarization credentials (Apple ID + app-specific password + team ID), stored by
#      notarytool as a keychain profile:
#        xcrun notarytool store-credentials "carta-notarize" \
#            --apple-id <Apple ID> --team-id <Team ID>
#      (it asks for the app-specific password and checks it with Apple before saving)
#
#   2. Password of the signing certificate (.p12), also used to unlock the login keychain:
#        security add-generic-password -a "$USER" -s "carta-codesign" -w
#      (with -w last and no value, it prompts for the password)
#
# Override the names below with NOTARY_PROFILE / CODESIGN_ITEM if you stored them differently.

export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh"  # This loads nvm
[ -s "$NVM_DIR/bash_completion" ] && \. "$NVM_DIR/bash_completion"  # This loads nvm bash_completion

source ./dmg_config
nvm use "${NODE_VERSION}" || exit 1

NOTARY_PROFILE=${NOTARY_PROFILE:-carta-notarize}
CODESIGN_ITEM=${CODESIGN_ITEM:-carta-codesign}
LOGIN_KEYCHAIN=~/Library/Keychains/login.keychain-db

## packaging ##
cd ${PACKAGING_PATH}/pack
rm -rf ${PACKAGING_PATH}/pack/dist

# notarize setting #
# The secrets can only be read while the login keychain is unlocked in this process's security
# session: true in the user's GUI login session, not over SSH and not in a launchd job with
# SessionCreate (the GitHub runner's LaunchAgent has it by default: remove it, see the
# macos-electron skill). This script does not unlock the keychain itself.
if ! security show-keychain-info "$LOGIN_KEYCHAIN" > /dev/null 2>&1; then
    echo "The login keychain is locked in this session, so the signing secrets can't be read."
    echo "GitHub runner: remove SessionCreate from its LaunchAgent plist and reload the runner."
    echo "Terminal / SSH: run 'security unlock-keychain $LOGIN_KEYCHAIN' first."
    exit 1
fi
password=$(security find-generic-password -a "$USER" -s "$CODESIGN_ITEM" -w "$LOGIN_KEYCHAIN" 2>/dev/null)
if [ -z "$password" ]; then
    echo "Keychain item '$CODESIGN_ITEM' not found in the login keychain."
    echo "Create it with: security add-generic-password -a \"\$USER\" -s \"$CODESIGN_ITEM\" -w"
    exit 1
fi
# Signing certificate (.p12): CARTA_CSC_LINK (e.g. set in the runner's .env), otherwise the
# only .p12 file in ~/private_keys.
if [ -z "$CARTA_CSC_LINK" ]; then
    P12_FILES=$(ls ~/private_keys/*.p12 2>/dev/null)
    if [ "$(printf '%s\n' "$P12_FILES" | grep -c .)" != "1" ]; then
        echo "Set CARTA_CSC_LINK to the signing certificate (.p12): ~/private_keys has none or several."
        exit 1
    fi
    CARTA_CSC_LINK=$P12_FILES
fi
export CSC_LINK=$CARTA_CSC_LINK
export CSC_KEY_PASSWORD=$password
unset password

# electron-builder uses APPLE_KEYCHAIN_PROFILE only when APPLE_ID / APPLE_APP_SPECIFIC_PASSWORD
# and APPLE_API_KEY* are not set, so make sure none of them leak in from the environment.
unset APPLE_ID APPLE_APP_SPECIFIC_PASSWORD APPLE_ID_PASSWORD APPLE_TEAM_ID
unset APPLE_API_KEY APPLE_API_KEY_ID APPLE_API_ISSUER
export APPLE_KEYCHAIN_PROFILE=$NOTARY_PROFILE

# Fail early if the notarytool profile is missing or its credentials are wrong.
# store-credentials saves the profile in the login keychain when given --keychain, otherwise
# (recent macOS) in the data protection keychain: look in the login keychain first, then default.
if xcrun notarytool history --keychain-profile "$APPLE_KEYCHAIN_PROFILE" --keychain "$LOGIN_KEYCHAIN" > /dev/null 2>&1; then
    export APPLE_KEYCHAIN=$LOGIN_KEYCHAIN
elif xcrun notarytool history --keychain-profile "$APPLE_KEYCHAIN_PROFILE" > /dev/null 2>&1; then
    unset APPLE_KEYCHAIN
else
    echo "notarytool keychain profile '$APPLE_KEYCHAIN_PROFILE' not usable."
    echo "Create it with: xcrun notarytool store-credentials \"$APPLE_KEYCHAIN_PROFILE\" --apple-id <Apple ID> --team-id <Team ID> --keychain $LOGIN_KEYCHAIN"
    exit 1
fi
echo "notarytool profile: $APPLE_KEYCHAIN_PROFILE (${APPLE_KEYCHAIN:-default keychain})"

export DEBUG=@electron/notarize*
export CSC_PARALLELIZATION=false
# notarize setting #

npm install || exit 1


# The workflow uploads the DMG as an artifact; releases are published by hand.
# Without --publish never, electron-builder tries to publish to GitHub when CI is set.
if [ $ARCH == "arm64" ]; then
    ${PACKAGING_PATH}/pack/node_modules/.bin/electron-builder build --mac --arm64 --publish never
else
    ${PACKAGING_PATH}/pack/node_modules/.bin/electron-builder build --mac --x64 --publish never
fi
