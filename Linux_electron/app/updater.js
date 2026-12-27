const { app, BrowserWindow, dialog, shell } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { autoUpdater, CancellationToken } = require('electron-updater');

const RELEASES_URL = 'https://github.com/CARTAvis/carta/releases/latest';
const REMIND_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
const APP_IMAGE = process.env.APPIMAGE;

// electron-updater only checks, downloads and verifies. installUpdate says why
autoUpdater.autoDownload = false;
autoUpdater.autoInstallOnAppQuit = false;
autoUpdater.logger = null;
// Errors also reject the promises below. Without a listener, the event itself would throw
autoUpdater.on('error', () => {});

let isBusy = false;

// The user's answers: the version to skip, and when to ask again
const getAnswersPath = () => path.join(app.getPath('userData'), 'update.json');

function readAnswers() {
  try {
    return JSON.parse(fs.readFileSync(getAnswersPath(), 'utf8'));
  } catch {
    return {};
  }
}

function saveAnswers(answers) {
  try {
    fs.writeFileSync(getAnswersPath(), JSON.stringify(answers));
  } catch (err) {
    console.error('Could not save the answer about the update:', err.message);
  }
}

async function ask(window, options) {
  const all = { type: 'info', title: 'CARTA Update', noLink: true, ...options };
  const { response } = await (window.isDestroyed() ? dialog.showMessageBox(all) : dialog.showMessageBox(window, all));
  return response;
}

function openProgressWindow(parent, onCancel) {
  const window = new BrowserWindow({
    parent: parent.isDestroyed() ? undefined : parent, width: 380, height: 110, resizable: false, minimizable: false,
    maximizable: false, title: 'Downloading CARTA Update', webPreferences: { sandbox: true }
  });
  window.setMenu(null);
  const html = `<!DOCTYPE html><meta charset="utf-8"><title>Downloading CARTA Update</title>
    <style>:root { color-scheme: light dark } body { font: 13px sans-serif; margin: 20px } progress { width: 100% }</style>
    <progress max="100"></progress><p>Close this window to cancel.</p>`;
  window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).catch(() => {});
  window.once('closed', onCancel);
  return window;
}

/** Downloads the update and returns its path, or null if the user cancels. */
async function downloadUpdate(parent) {
  const token = new CancellationToken();
  let isDone = false;
  const progressWindow = openProgressWindow(parent, () => !isDone && token.cancel());
  const showProgress = ({ percent }) => {
    if (!progressWindow.isDestroyed()) {
      progressWindow.webContents.executeJavaScript(`document.querySelector('progress').value = ${Number(percent)}`).catch(() => {});
    }
  };
  autoUpdater.on('download-progress', showProgress);
  try {
    const [file] = await autoUpdater.downloadUpdate(token);
    return file;
  } catch (err) {
    if (token.cancelled) {
      return null;
    }
    throw err;
  } finally {
    isDone = true;
    autoUpdater.off('download-progress', showProgress);
    if (!progressWindow.isDestroyed()) {
      progressWindow.destroy();
    }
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

function canReplaceAppImage() {
  try {
    fs.accessSync(path.dirname(APP_IMAGE), fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

async function offerUpdate(window, version) {
  const canReplace = canReplaceAppImage();
  const response = await ask(window, {
    message: `CARTA ${version} is available`,
    detail: `You have CARTA ${app.getVersion()}.`
      + (canReplace ? '' : `\n\nCARTA cannot update itself, because you cannot write to ${path.dirname(APP_IMAGE)}.`),
    buttons: [canReplace ? 'Update' : 'Open Download Page', 'Remind Me in 7 Days', 'Skip This Version'],
    defaultId: 0,
    // Closing the dialog asks again at the next start
    cancelId: -1
  });
  if (response === 1) {
    saveAnswers({ remindAfter: Date.now() + REMIND_AFTER_MS });
  } else if (response === 2) {
    saveAnswers({ skippedVersion: version });
  }
  if (response !== 0) {
    return;
  }
  if (!canReplace) {
    await shell.openExternal(RELEASES_URL);
    return;
  }

  const file = await downloadUpdate(window);
  if (!file) {
    return;
  }
  await installUpdate(file);
  const next = await ask(window, {
    message: `CARTA ${version} is installed`,
    detail: 'It starts the next time you open CARTA. If you restart now, the open images are closed.',
    buttons: ['Restart Now', 'Later'],
    defaultId: 1,
    cancelId: 1
  });
  if (next === 0) {
    restart();
  }
}

/** Only an AppImage can update itself. */
function canUpdate() {
  return app.isPackaged && Boolean(APP_IMAGE);
}

/**
 * Looks for a newer CARTA release, and offers to install it.
 *
 * The check at the start (`isManual` is false) shows nothing when there is no update or no network, and respects the
 * user's earlier answers.
 */
async function checkForUpdates(window, isManual) {
  if (!canUpdate() || isBusy || (!isManual && process.env.CARTA_DISABLE_UPDATE_CHECK)) {
    return;
  }
  isBusy = true;
  let hasOffered = false;
  try {
    const { remindAfter = 0, skippedVersion } = isManual ? {} : readAnswers();
    if (Date.now() < remindAfter) {
      return;
    }
    const { isUpdateAvailable, updateInfo } = await autoUpdater.checkForUpdates();
    if (isUpdateAvailable && updateInfo.version !== skippedVersion) {
      hasOffered = true;
      await offerUpdate(window, updateInfo.version);
    } else if (isManual) {
      await ask(window, { message: 'You have the latest version of CARTA', detail: `CARTA ${app.getVersion()}`, buttons: ['OK'] });
    }
  } catch (err) {
    console.error('Update failed:', err.message);
    if (isManual || hasOffered) {
      await ask(window, {
        type: 'error',
        message: hasOffered ? 'Could not update CARTA' : 'Could not check for updates',
        detail: `${err.message.split('\n')[0].slice(0, 300)}${hasOffered ? '\n\nYou still have the current version.' : ''}`,
        buttons: ['OK']
      });
    }
  } finally {
    isBusy = false;
  }
}

module.exports = { canUpdate, checkForUpdates };
