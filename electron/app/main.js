const { app, BrowserWindow, Menu, dialog, ipcMain, screen, session, shell } = require('electron');
const { spawn, spawnSync } = require('child_process');
const crypto = require('crypto');
const net = require('net');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const windowStateKeeper = require('electron-window-state');
const { parseArguments } = require('./arguments');
const platform = require('./platform');
const { saveDownloadsOneByOne } = require('./save-downloads');
const { canUpdate, checkForUpdates } = require('./updater');
const { WindowList, shouldRestoreWindows } = require('./window-list');

const BACKEND = path.join(process.resourcesPath, 'carta-backend/bin', process.platform === 'win32' ? 'carta_backend.exe' : 'carta_backend');
const FRONTEND_FOLDER = path.join(process.resourcesPath, 'frontend');
const ICON = path.join(FRONTEND_FOLDER, 'carta_icon_128px.png');
const MANUAL_URL = 'https://carta.readthedocs.io/en/latest';
const KILL_TIMEOUT_MS = 3000;
// The longest time to wait for a page that saves its session. A page that hangs must not keep the app open.
const MAX_SAVE_TIME_MS = 1500;
// Of the backend
const SETTINGS_FOLDER = path.join(os.homedir(), require('./package.json').settingsFolder);
const FIRST_IMAGE_TIMEOUT_S = 60;

let args;
try {
  args = parseArguments(process.argv.slice(1));
} catch (err) {
  const message = err.code === 'ENOENT' ? `${err.path} does not exist.` : err.message;
  console.error(`Error: ${message}`);
  platform.showStartError(message);
  process.exit(1);
}

if (args.help || args.version) {
  const { status } = spawnSync(BACKEND, [args.help ? '--help' : '--version'], { stdio: 'inherit' });
  if (args.help) {
    console.log('Additional Electron option:\n      --inspect      Open the DevTools in the Electron window.');
  }
  process.exit(status ?? 1);
}

// All windows share the saved sessions, and only one program can use them. A second start, such as for a file from the file manager,
// opens a window here. The arguments go with it, because Electron changes the order of the others.
if (!app.requestSingleInstanceLock({ argv: process.argv.slice(1), cwd: process.cwd() })) {
  process.exit(0);
}

const authToken = crypto.randomUUID();
const backends = new Set();
const cartaWindows = new Set();
const windowList = new WindowList(path.join(app.getPath('userData'), 'windows.json'));
let hasCheckedForUpdates = false;
let isQuitting = false;
let rememberTimer;

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** Lets the page save its session, and returns the ID of the session. `isWindowClosed`: the user closes only this window. */
async function savePage(window, isWindowClosed) {
  const save = window.webContents.executeJavaScript(`window.app?.lastSessionStore?.saveBeforeClose?.(${isWindowClosed})`).catch(() => undefined);
  const sessionId = await Promise.race([save, new Promise(resolve => setTimeout(resolve, MAX_SAVE_TIME_MS))]);
  return typeof sessionId === 'string' ? sessionId : undefined;
}

const getPlace = window => ({ ...window.getNormalBounds(), isMaximized: window.isMaximized(), isFullScreen: window.isFullScreen() });
const getOpenWindows = () => [...cartaWindows].filter(window => !window.isDestroyed() && !window.isClosing);

/** Saves where the windows are now, for a start after a crash. A window that the user closed while others stay open does not come back. */
function rememberWindows() {
  const windows = getOpenWindows();
  if (!isQuitting && windows.length > 0) {
    windowList.save(windows.map(getPlace));
  }
}

function rememberWindowsSoon() {
  clearTimeout(rememberTimer);
  rememberTimer = setTimeout(rememberWindows, 500);
}

async function saveAndQuit() {
  if (isQuitting) {
    return;
  }
  isQuitting = true;
  const windows = getOpenWindows();
  const places = windows.map(getPlace);
  windows.forEach(window => window.hide());
  const sessionIds = await Promise.all(windows.map(window => savePage(window, false)));
  if (windows.length > 0) {
    windowList.save(places.map((place, i) => ({ ...place, sessionId: sessionIds[i] })));
  }
  app.quit();
}

function startBackend(port, folder) {
  const backend = spawn(
    BACKEND,
    [folder, `--port=${port}`, `--frontend_folder=${FRONTEND_FOLDER}`, '--no_browser', '--enable_scripting', '--end-with-stdin', ...args.backendOptions],
    { ...platform.backendProcess, stdio: ['pipe', 'inherit', 'pipe'], windowsHide: true, env: { ...process.env, CARTA_AUTH_TOKEN: authToken } }
  );
  // It can end before the app closes its stdin.
  backend.stdin.on('error', () => {});
  backends.add(backend);
  backend.once('exit', () => backends.delete(backend));
  return backend;
}

function stopBackend(backend) {
  if (!backends.has(backend) || backend.stopping) {
    return;
  }
  backend.stopping = true;
  // It then stops its work and removes its temporary files. A signal would do the same, but Windows has none. If the app itself crashes,
  // the system closes the stdin.
  backend.stdin.end();
  setTimeout(() => backends.has(backend) && backend.kill('SIGKILL'), KILL_TIMEOUT_MS);
}

/** `place`: from `WindowList`. `params`: of the address, such as the workspace to open. `size`: of the page */
async function createWindow({ files = [], folder = args.folder, place, params, size } = {}) {
  // Only the first window can use the port that the user asked for
  const port = args.port && backends.size === 0 ? args.port : await getFreePort();
  const backend = startBackend(port, folder);

  const state = windowStateKeeper({ defaultWidth: 1920, defaultHeight: 1080 });
  const focused = BrowserWindow.getFocusedWindow();
  const [x, y] = focused ? focused.getPosition().map(v => v + 25) : [state.x, state.y];

  const window = new BrowserWindow({
    x: place ? place.x : x,
    y: place ? place.y : y,
    width: size?.width ?? place?.width ?? state.width,
    height: size?.height ?? place?.height ?? state.height,
    useContentSize: Boolean(size),
    show: false,
    icon: ICON,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false }
  });
  // Do not open the next new window as large as a restored or a maximized one of another place.
  if (!place && !size) {
    state.manage(window);
  }
  cartaWindows.add(window);
  platform.prepareWindow(window, { icon: ICON, openWindow, openManual });
  for (const event of ['resize', 'move', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) {
    window.on(event, rememberWindowsSoon);
  }

  window.webContents.session.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(['multiple-automatic-downloads', 'clipboard-sanitized-write', 'fullscreen'].includes(permission));
  });

  // Open web pages, such as the user manual, in the browser. Popped-out widgets stay in the app
  window.webContents.setWindowOpenHandler(({ url, features }) => {
    if (url.startsWith('file:') && new URL(url).pathname.endsWith('/index.html')) {
      // Another CARTA window, such as for a workspace in its own size, needs its own backend.
      const [width, height] = ['width', 'height'].map(name => Number(new RegExp(`\\b${name}=(\\d+)`).exec(features)?.[1]));
      openWindow({ params: new URL(url).searchParams, size: width && height ? { width, height } : undefined });
      return { action: 'deny' };
    }
    if (/^https?:/.test(url) && new URL(url).hostname !== 'localhost') {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  // The frontend asks for confirmation before it unloads. Electron shows no such dialog, and only ignores the close
  window.webContents.on('will-prevent-unload', event => event.preventDefault());

  window.once('ready-to-show', () => {
    if (place?.isMaximized) {
      window.maximize();
    }
    window.show();
    if (place?.isFullScreen) {
      window.setFullScreen(true);
    }
    rememberWindowsSoon();
    if (!hasCheckedForUpdates) {
      hasCheckedForUpdates = true;
      checkForUpdates(window, false, () => windowList.restoreAtNextStart());
    }
  });
  window.on('close', event => {
    if (window.isClosing || isQuitting) {
      return;
    }
    event.preventDefault();
    if (platform.shouldKeepWindows()) {
      return;
    }
    // Closing the last window ends the app, and the window comes back at the next start.
    if (getOpenWindows().length === 1) {
      saveAndQuit();
      return;
    }
    window.isClosing = true;
    window.hide();
    savePage(window, true).then(() => window.isDestroyed() || window.destroy());
  });
  window.once('closed', () => {
    cartaWindows.delete(window);
    stopBackend(backend);
    rememberWindows();
  });

  backend.once('error', err => dialog.showErrorBox('CARTA backend', `Could not start the backend.\n${err.message}`));
  let lastMessages = '';
  backend.stderr.on('data', data => {
    process.stderr.write(data);
    lastMessages = (lastMessages + data).slice(-1000);
  });
  backend.once('close', (code, signal) => {
    if (!backend.stopping && !isQuitting && !window.isDestroyed()) {
      dialog.showMessageBox(window, {
        type: 'error',
        message: 'The server of CARTA has stopped.',
        detail: `${lastMessages.trim() || (signal ? `It was ended by ${signal}.` : `It ended with the code ${code}.`)}\n\nOpen a new window to go on.`
      });
    }
  });

  const names = files.map(platform.toFrontendPath);
  const url = pathToFileURL(path.join(FRONTEND_FOLDER, 'index.html'));
  const kept = new URLSearchParams(params);
  ['socketUrl', 'token'].forEach(name => kept.delete(name));
  if (place?.sessionId !== undefined) {
    kept.set('lastSession', place.sessionId);
  }
  const query = [`socketUrl=ws://localhost:${port}`, `token=${authToken}`, kept.toString()].filter(Boolean);
  // The frontend splits "files" at every comma. If a name has one, open only the first file here and append the others
  const appendOthers = names.length > 1 && names.some(name => name.includes(','));
  if (names.length === 1 || appendOthers) {
    query.push(`file=${encodeURIComponent(names[0])}`);
  } else if (names.length > 1) {
    query.push(`files=${names.map(encodeURIComponent).join(',')}`);
  }
  url.search = query.join('&');
  if (args.inspect) {
    window.webContents.openDevTools();
  }
  await window.loadURL(url.href);
  if (appendOthers) {
    await appendFiles(window.webContents, names.slice(1));
  }
}

/** Appends images to the open ones, after the image that the window opens at the start if `waitForImage` is set. */
function appendFiles(webContents, files, waitForImage = true) {
  return webContents.executeJavaScript(`(async () => {
    for (let i = 0; ${waitForImage} && i < ${FIRST_IMAGE_TIMEOUT_S * 10} && !window.app?.activeFrame; i++) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    for (const file of ${JSON.stringify(files)}) {
      await window.app?.appendFile(file);
    }
  })()`, true);
}

function openWindow(options) {
  createWindow(options).catch(err => {
    console.error(err);
    dialog.showErrorBox('CARTA', `Could not open a CARTA window.\n${err.message}`);
  });
}

function openManual() {
  shell.openExternal(MANUAL_URL);
}

Menu.setApplicationMenu(Menu.buildFromTemplate([
  {
    label: 'CARTA',
    submenu: [
      { label: 'New CARTA Window', accelerator: 'CmdOrCtrl+N', click: () => openWindow() },
      { type: 'separator' },
      { role: 'togglefullscreen' },
      { role: 'toggleDevTools' },
      {
        label: 'Check for Updates...',
        visible: canUpdate(),
        click: (_item, window) => window && checkForUpdates(window, true, () => windowList.restoreAtNextStart())
      },
      { label: 'CARTA User Manual', click: openManual },
      ...platform.getMenuItems(ICON),
      { type: 'separator' },
      { role: 'close', label: 'Close Window' },
      { label: 'Quit CARTA', accelerator: 'CmdOrCtrl+Q', click: () => saveAndQuit() }
    ]
  },
  { role: 'editMenu' }
]));

// The preload script sends the paths of the files that the user drops on the window
ipcMain.on('carta:open-dropped-files', (event, files) => {
  appendFiles(event.sender, files.map(platform.toFrontendPath), false).catch(err => console.error('Failed to open the dropped files:', err));
});

platform.watchOpenedFiles(files => openWindow({ files, folder: path.dirname(files[0]) }));

app.whenReady().then(() => {
  platform.onReady();
  // All windows share this session
  saveDownloadsOneByOne(session.defaultSession);
  // The windows of the last time come back, and files or a folder from the command line get a window of their own.
  const preferencesPath = path.join(SETTINGS_FOLDER, 'config/preferences.json');
  const isAfterUpdate = windowList.takeRestoreMark();
  const places = isAfterUpdate || shouldRestoreWindows(preferencesPath) ? windowList.load(screen.getAllDisplays().map(({ workArea }) => workArea)) : [];
  places.forEach(place => openWindow({ place }));
  const files = [...args.files, ...platform.takeOpenedFiles()];
  if (files.length > 0 || args.isFolderGiven || places.length === 0) {
    openWindow({ files, folder: files.length > 0 ? path.dirname(files[0]) : args.folder });
  }
});

app.on('second-instance', (_event, _argv, _cwd, { argv, cwd }) => {
  try {
    const { files, folder } = parseArguments(argv, cwd);
    openWindow({ files, folder });
  } catch (err) {
    dialog.showErrorBox('CARTA', `Could not open the file.\n${err.message}`);
  }
});

app.on('window-all-closed', () => app.quit());

app.on('before-quit', event => {
  if (!isQuitting && getOpenWindows().length > 0) {
    event.preventDefault();
    saveAndQuit();
  }
});

// Do not leave a backend behind
app.on('will-quit', event => {
  if (backends.size === 0) {
    return;
  }
  event.preventDefault();
  for (const backend of backends) {
    backend.once('exit', () => backends.size === 0 && app.quit());
    stopBackend(backend);
  }
});

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => saveAndQuit());
}
