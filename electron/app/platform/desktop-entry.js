const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { desktopName, name, productName } = require('../package.json');

const DATA_FOLDER = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share');
const ENTRY_FOLDER = path.join(DATA_FOLDER, 'applications');
// Same name as desktopName in package.json, so that the desktop matches the windows to the entry
const ENTRY_PATH = path.join(ENTRY_FOLDER, desktopName);
const ICON_NAME = path.parse(desktopName).name;
const ICON_PATH = path.join(DATA_FOLDER, `icons/hicolor/128x128/apps/${ICON_NAME}.png`);

// Escapes for the Desktop Entry Specification: first those of a quoted Exec argument, then those of any string value
const escapeString = value => value.replace(/\\/g, '\\\\');
const quoteExec = value => escapeString(`"${value.replace(/["`$\\]/g, '\\$&')}"`);

function getEntry(appImage) {
  return `[Desktop Entry]
Type=Application
Name=${productName}
Comment=Cube Analysis and Rendering Tool for Astronomy
Exec=${quoteExec(appImage)} %F
TryExec=${escapeString(appImage)}
Icon=${ICON_NAME}
Terminal=false
Categories=Science;
MimeType=application/fits;image/fits;application/x-hdf5;application/x-asdf;
StartupWMClass=${name}
`;
}

// File managers find the applications of a file type in a cache
function updateCache() {
  const { status } = spawnSync('update-desktop-database', [ENTRY_FOLDER], { stdio: 'ignore' });
  return status === 0;
}

function isRegistered() {
  return fs.existsSync(ENTRY_PATH);
}

/** Adds CARTA to the applications of this user. Returns whether file managers can also offer it for FITS files. */
function register(appImage, icon) {
  // GLib, which GNOME and others use, ignores an entry with an escaped "%" in the path of its program
  if (appImage.includes('%')) {
    throw new Error(`The path of the AppImage must not contain "%": ${appImage}`);
  }
  fs.mkdirSync(path.dirname(ICON_PATH), { recursive: true });
  fs.copyFileSync(icon, ICON_PATH);
  fs.mkdirSync(ENTRY_FOLDER, { recursive: true });
  fs.writeFileSync(ENTRY_PATH, getEntry(appImage));
  return updateCache();
}

function unregister() {
  fs.rmSync(ENTRY_PATH, { force: true });
  fs.rmSync(ICON_PATH, { force: true });
  updateCache();
}

module.exports = { isRegistered, register, unregister };
