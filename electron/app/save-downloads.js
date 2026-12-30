const { app, BrowserWindow, dialog } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

/** Returns `filePath`, or the first "name (n).ext" that no file has. */
function getFreePath(filePath) {
  const { dir, name, ext } = path.parse(filePath);
  let freePath = filePath;
  for (let i = 1; fs.existsSync(freePath); i++) {
    freePath = path.join(dir, `${name} (${i})${ext}`);
  }
  return freePath;
}

/** Returns the folder for downloads, or the home folder if the system has none, such as on a disk that is gone. */
function getDownloadsFolder() {
  try {
    return app.getPath('downloads');
  } catch {
    return os.homedir();
  }
}

// The save dialogs of all windows, one after another
let lastSave = Promise.resolve();
let lastFolder = null;

async function askWhereToSave(tempPath, fileName, window) {
  const options = { defaultPath: getFreePath(path.join(lastFolder ?? getDownloadsFolder(), fileName)) };
  const isWindowOpen = window && !window.isDestroyed();
  const { canceled, filePath } = await (isWindowOpen ? dialog.showSaveDialog(window, options) : dialog.showSaveDialog(options));
  if (canceled || !filePath) {
    return;
  }
  // The folder can be on another disk, where a rename fails
  await fs.promises.copyFile(tempPath, filePath);
  lastFolder = path.dirname(filePath);
}

/**
 * Asks where to save each downloaded file, one file at a time.
 *
 * CARTA can export several files at once, such as the Stokes Q and U profiles. Electron then asks for all of them at
 * once. On Linux, the dialogs open on top of each other, the last file first. On macOS, only one opens, so
 * macOS_electron has the same fix.
 */
function saveDownloadsOneByOne(session) {
  session.on('will-download', (_event, item, webContents) => {
    const fileName = item.getFilename();
    // Electron shows no dialog of its own for an item that has a path
    const tempFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'carta-download-'));
    const tempPath = path.join(tempFolder, 'download');
    item.setSavePath(tempPath);

    item.once('done', (_doneEvent, state) => {
      const window = webContents && !webContents.isDestroyed() ? BrowserWindow.fromWebContents(webContents) : null;
      lastSave = lastSave
        .then(() => {
          if (state !== 'completed') {
            throw new Error(`The download was ${state}.`);
          }
          return askWhereToSave(tempPath, fileName, window);
        })
        .catch((err) => {
          console.error(`Failed to save ${fileName}:`, err);
          dialog.showErrorBox('Save Failed', `Could not save ${fileName}.\n${err.message}`);
        })
        .finally(() => fs.promises.rm(tempFolder, { recursive: true, force: true }));
    });
  });
}

module.exports = { saveDownloadsOneByOne };
