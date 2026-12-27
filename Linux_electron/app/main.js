const { app, BrowserWindow, Menu, dialog, ipcMain, session, shell } = require('electron');
const { spawn, spawnSync } = require('child_process');
const crypto = require('crypto');
const net = require('net');
const path = require('path');
const { pathToFileURL } = require('url');
const windowStateKeeper = require('electron-window-state');
const { parseArguments } = require('./arguments');
const { saveDownloadsOneByOne } = require('./save-downloads');

const BACKEND_BIN = path.join(process.resourcesPath, 'carta-backend/bin');
const FRONTEND_FOLDER = path.join(process.resourcesPath, 'frontend');
const MANUAL_URL = 'https://carta.readthedocs.io/en/latest';
const KILL_TIMEOUT_MS = 3000;

let args;
try {
  args = parseArguments(process.argv.slice(1));
} catch (err) {
  console.error(err.code === 'ENOENT' ? `Error: ${err.path} does not exist` : err.message);
  process.exit(1);
}

if (args.help || args.version) {
  const { status } = spawnSync(path.join(BACKEND_BIN, 'run.sh'), [args.help ? '--help' : '--version'], { stdio: 'inherit' });
  if (args.help) {
    console.log('Additional Electron option:\n      --inspect      Open the DevTools in the Electron window.');
  }
  process.exit(status ?? 1);
}

const authToken = crypto.randomUUID();
const backends = new Set();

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

function startBackend(port) {
  const backend = spawn(
    path.join(BACKEND_BIN, 'run.sh'),
    [args.folder, `--port=${port}`, `--frontend_folder=${FRONTEND_FOLDER}`, '--no_browser', '--enable_scripting', ...args.backendOptions],
    { stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, CARTA_AUTH_TOKEN: authToken } }
  );
  backends.add(backend);
  backend.once('exit', () => backends.delete(backend));
  return backend;
}

function stopBackend(backend) {
  if (!backends.has(backend) || backend.stopping) {
    return;
  }
  backend.stopping = true;
  backend.kill('SIGTERM');
  setTimeout(() => backends.has(backend) && backend.kill('SIGKILL'), KILL_TIMEOUT_MS);
}

async function createWindow(files = []) {
  // Only the first window can use the port that the user asked for
  const port = args.port && backends.size === 0 ? args.port : await getFreePort();
  const backend = startBackend(port);

  const state = windowStateKeeper({ defaultWidth: 1920, defaultHeight: 1080 });
  const focused = BrowserWindow.getFocusedWindow();
  const [x, y] = focused ? focused.getPosition().map(v => v + 25) : [state.x, state.y];

  const window = new BrowserWindow({
    x,
    y,
    width: state.width,
    height: state.height,
    show: false,
    icon: path.join(FRONTEND_FOLDER, 'carta_icon_128px.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false }
  });
  state.manage(window);

  window.webContents.session.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(['multiple-automatic-downloads', 'clipboard-sanitized-write', 'fullscreen'].includes(permission));
  });

  // Open web pages, such as the user manual, in the browser. Popped-out widgets stay in the app
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url) && new URL(url).hostname !== 'localhost') {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  // The frontend asks for confirmation before it unloads. Electron shows no such dialog, and only ignores the close
  window.webContents.on('will-prevent-unload', event => event.preventDefault());

  window.once('ready-to-show', () => window.show());
  window.once('closed', () => stopBackend(backend));

  backend.once('error', err => dialog.showErrorBox('CARTA backend', `Could not start the backend.\n${err.message}`));
  backend.once('exit', (code, signal) => {
    if (!backend.stopping && !window.isDestroyed()) {
      dialog.showErrorBox('CARTA backend', `The backend stopped unexpectedly (${signal ?? `exit code ${code}`}).`);
    }
  });

  const url = pathToFileURL(path.join(FRONTEND_FOLDER, 'index.html'));
  const query = [`socketUrl=ws://localhost:${port}`, `token=${authToken}`];
  // The frontend splits "files" at every comma, so a file with a comma in its name only opens on its own
  if (files.length === 1) {
    query.push(`file=${encodeURIComponent(files[0])}`);
  } else if (files.length > 1) {
    query.push(`files=${files.map(encodeURIComponent).join(',')}`);
  }
  url.search = query.join('&');
  if (args.inspect) {
    window.webContents.openDevTools();
  }
  await window.loadURL(url.href);
}

function openWindow(files) {
  createWindow(files).catch(err => {
    console.error(err);
    dialog.showErrorBox('CARTA', `Could not open a CARTA window.\n${err.message}`);
  });
}

Menu.setApplicationMenu(Menu.buildFromTemplate([
  {
    label: 'CARTA',
    submenu: [
      { label: 'New CARTA Window', accelerator: 'Ctrl+N', click: () => openWindow() },
      { type: 'separator' },
      { role: 'togglefullscreen' },
      { role: 'toggleDevTools' },
      { label: 'CARTA User Manual', click: () => shell.openExternal(MANUAL_URL) },
      { type: 'separator' },
      { role: 'quit' }
    ]
  },
  { role: 'editMenu' }
]));

// The preload script sends the paths of the files that the user drops on the window
ipcMain.on('carta:open-dropped-files', (event, files) => {
  event.sender.executeJavaScript(`(async () => {
    for (const file of ${JSON.stringify(files)}) {
      await window.app?.appendFile(file);
    }
  })()`, true).catch(err => console.error('Failed to open the dropped files:', err));
});

app.whenReady().then(() => {
  // All windows share this session
  saveDownloadsOneByOne(session.defaultSession);
  openWindow(args.files);
});

app.on('window-all-closed', () => app.quit());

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
  process.on(signal, () => app.quit());
}
