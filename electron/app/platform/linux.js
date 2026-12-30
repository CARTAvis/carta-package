const { app, dialog } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const desktopEntry = require('./desktop-entry');

const APP_IMAGE = process.env.APPIMAGE;

function toggleDesktopEntry(item, icon) {
  try {
    if (!item.checked) {
      desktopEntry.unregister();
      return;
    }
    const canOpenFiles = desktopEntry.register(APP_IMAGE, icon);
    dialog.showMessageBox({
      type: 'info',
      message: 'CARTA is now in your applications menu.',
      detail: (canOpenFiles
        ? 'To open an image from the file manager, right-click it and choose CARTA under "Open With". You can also make CARTA the default there.'
        : 'File managers may not offer CARTA for images, because update-desktop-database is missing. It is in the package desktop-file-utils.')
        + '\n\nIf you move or rename the AppImage, turn this option off and on again.'
    });
  } catch (err) {
    dialog.showErrorBox('CARTA', `Could not change the applications menu.\n${err.message}`);
  } finally {
    item.checked = desktopEntry.isRegistered();
  }
}

function canReplaceApp() {
  try {
    fs.accessSync(path.dirname(APP_IMAGE), fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Replaces the AppImage. The running app keeps the old one until it quits.
 *
 * electron-updater deletes the old AppImage before it moves the new one, so a failure in between, such as a full disk,
 * would leave no CARTA. It can also change the file name, which breaks the desktop entry. So copy the new file next to the
 * old one, then rename it over the old one in a single step.
 */
async function installUpdate(file) {
  const newFile = `${APP_IMAGE}.new`;
  try {
    await fs.promises.copyFile(file, newFile);
    await fs.promises.chmod(newFile, 0o755);
    await fs.promises.rename(newFile, APP_IMAGE);
  } finally {
    await fs.promises.rm(newFile, { force: true });
    await fs.promises.rm(file, { force: true });
  }
}

function restart() {
  // Not app.relaunch, which starts a helper from the AppImage that is being closed
  app.once('quit', () => spawn(APP_IMAGE, [], { detached: true, stdio: 'ignore' }).unref());
  app.quit();
}

module.exports = {
  // Only an AppImage has one file that an update can replace.
  hasUpdates: Boolean(APP_IMAGE),
  canReplaceApp,
  installUpdate,
  restart,
  getMenuItems: icon => [{
    label: 'Show in Applications Menu',
    type: 'checkbox',
    checked: desktopEntry.isRegistered(),
    // Only the AppImage has a path that stays
    visible: Boolean(APP_IMAGE),
    click: item => toggleDesktopEntry(item, icon)
  }]
};
