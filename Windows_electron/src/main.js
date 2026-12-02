'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  shell,
} = require('electron');
const { BackendSession } = require('./modules/backend-session');
const { parseDesktopArguments, resolveRequestFiles } = require('./modules/cli');
const { appendFiles } = require('./modules/frontend-adapter');
const { buildFrontendUrl } = require('./modules/frontend-url');
const { createLogger } = require('./modules/logger');
const { PathGateway } = require('./modules/path-gateway');
const { AppError, asAppError } = require('./modules/app-error');
const { assertBackendVersion, bundledBackendVersion } = require('./modules/backend-version');
const { WslGateway } = require('./modules/wsl-gateway');
const { createUpdateStateStore, UpdateManager } = require('./modules/update-manager');
const { createUpdateProgress } = require('./modules/update-progress');
const { createInstallerBridge } = require('./modules/installer-bridge');
const { installFullscreenEscape, toggleFullscreen } = require('./modules/fullscreen');
const { requestQuit } = require('./modules/quit-confirmation');
const { classifyNavigation } = require('./modules/navigation-policy');

const BACKEND_VERSION = bundledBackendVersion(require('../package.json'));

const records = new Map();
const runtimeCache = new Map();
let isQuitting = false;
let quitCleanupStarted = false;
let quitCleanup;
let logger;
let updateManager;

function selectedDistro(request) {
  return request.wslDistro || process.env.CARTA_WSL_DISTRO || 'Ubuntu';
}

function resourcePaths() {
  if (app.isPackaged) {
    return {
      bundle: path.join(process.resourcesPath, 'carta'),
      launcher: path.join(process.resourcesPath, 'launcher', 'carta-launcher.sh'),
    };
  }
  return {
    bundle: path.join(app.getAppPath(), 'carta'),
    launcher: path.join(app.getAppPath(), 'src', 'resources', 'carta-launcher.sh'),
  };
}

function sendStatus(record, phase, title, message, code = '') {
  record.status = { code, message, phase, title };
  if (!record.window.isDestroyed()) record.window.webContents.send('carta:status', record.status);
}

function lastLines(text, maxLength = 4_000) {
  const trimmed = String(text || '').trim();
  return trimmed.length > maxLength ? `…${trimmed.slice(-maxLength)}` : trimmed;
}

function diagnosticText(record) {
  const error = record.error;
  const backendOutput = lastLines(error?.details?.output);
  return [
    `CARTA Desktop ${app.getVersion()}`,
    `CARTA backend ${BACKEND_VERSION}`,
    `Electron ${process.versions.electron}`,
    `Windows ${os.release()} (${process.arch})`,
    `WSL distro: ${selectedDistro(record.request)}`,
    `Phase: ${record.status?.phase || 'unknown'}`,
    `Error: ${error?.code || 'none'}`,
    `Message: ${error?.message || 'none'}`,
    `Desktop log: ${logger.logPath}`,
    ...(backendOutput ? ['', 'Backend output:', backendOutput] : []),
  ].join('\n');
}

// Every open BrowserWindow, so a quit that does not finish shows what is left.
function openWindowsSummary() {
  return BrowserWindow.getAllWindows().map((window) => ({
    destroyed: window.isDestroyed(),
    id: window.id,
    title: window.isDestroyed() ? '' : window.getTitle(),
    visible: !window.isDestroyed() && window.isVisible(),
  }));
}

function logLifecycle(event, fields = {}) {
  logger?.info(event, { cartaWindows: records.size, openWindows: openWindowsSummary(), ...fields });
}

// Stops every backend once; later calls share the same cleanup.
function prepareToQuit() {
  if (!quitCleanup) {
    quitCleanupStarted = true;
    isQuitting = true;
    quitCleanup = Promise.all(Array.from(records.values(), (record) => record.session?.stop())).then(() => undefined);
  }
  return quitCleanup;
}

// Before an update installs, hide the CARTA windows (the installer bridge
// window stays) and stop every backend.
async function prepareToInstall() {
  for (const record of records.values()) {
    if (!record.window.isDestroyed()) record.window.hide();
  }
  await prepareToQuit();
}

// prepareToQuit() stops every backend and marks the app as quitting. If the
// update installer then fails to take over, undo that so windows can close
// and quit normally, and restart the backends the windows lost.
function recoverFromFailedInstall() {
  quitCleanupStarted = false;
  quitCleanup = undefined;
  isQuitting = false;
  for (const record of records.values()) {
    if (record.closing || record.window.isDestroyed()) continue;
    record.session = undefined;
    record.window.show();
    void record.window.loadFile(path.join(__dirname, 'ui', 'loading.html')).then(() => launchRecord(record));
  }
}

async function prepareRuntime(distro) {
  if (runtimeCache.has(distro)) return runtimeCache.get(distro);

  const preparation = (async () => {
    const wsl = new WslGateway({ distro });
    const environment = await wsl.preflight();
    const gateway = new PathGateway({ wsl });
    const nativeResources = resourcePaths();
    const [bundlePath, launcherPath] = await Promise.all([
      gateway.translate(nativeResources.bundle),
      gateway.translate(nativeResources.launcher),
    ]);
    const backendPath = `${bundlePath}/bin/carta_backend`;
    if (!(await wsl.pathExists(backendPath))) {
      throw new AppError('BACKEND_MISSING', 'The CARTA backend payload is incomplete.');
    }
    const version = (await wsl.exec('env', [
      `LD_LIBRARY_PATH=${bundlePath}/lib`,
      backendPath,
      '--version',
    ], { timeoutMs: 30_000 })).stdout;
    assertBackendVersion(version, BACKEND_VERSION);
    logger.info('runtime.ready', { distro: environment.distro, version });
    return { bundlePath, gateway, launcherPath, wsl };
  })().catch((error) => {
    runtimeCache.delete(distro);
    throw error;
  });

  runtimeCache.set(distro, preparation);
  return preparation;
}

function reportRejectedPaths(record, rejected) {
  if (rejected.length === 0 || record.window.isDestroyed()) return;
  const visible = rejected.slice(0, 20);
  const details = [
    ...visible.map((item) => `${item.input}\n  ${item.message}`),
    ...(rejected.length > visible.length ? [`…and ${rejected.length - visible.length} more`] : []),
  ].join('\n\n');
  void dialog.showMessageBox(record.window, {
    type: 'warning',
    title: 'Some files could not be opened',
    message: `${rejected.length} path${rejected.length === 1 ? '' : 's'} could not be opened.`,
    detail: details,
  });
}

async function launchRecord(record) {
  const generation = ++record.generation;
  record.error = undefined;
  if (record.session) {
    await record.session.stop();
    record.session = undefined;
  }

  let launchedSession;
  try {
    sendStatus(record, 'preflight', 'Checking WSL', 'Verifying Ubuntu, WSL 2, and the CARTA payload…');
    const runtime = await prepareRuntime(selectedDistro(record.request));
    if (generation !== record.generation || record.window.isDestroyed()) return;

    sendStatus(record, 'paths', 'Preparing files', 'Translating Windows paths for CARTA…');
    const translated = await runtime.gateway.translateMany(record.request.files);
    if (record.request.files.length > 0 && translated.accepted.length === 0) {
      const first = translated.rejected[0];
      throw new AppError(first.code, first.message, { details: { rejected: translated.rejected.length } });
    }
    const wslFiles = translated.accepted.map((item) => item.wslPath);
    const baseDirectory = wslFiles.length > 0
      ? path.posix.dirname(wslFiles[0])
      : await runtime.gateway.translate(os.homedir());
    if (generation !== record.generation || record.window.isDestroyed()) return;

    sendStatus(record, 'backend', 'Starting backend', 'Waiting for the CARTA backend to accept connections…');
    const session = new BackendSession({
      bundlePath: runtime.bundlePath,
      distro: selectedDistro(record.request),
      launcherPath: runtime.launcherPath,
      logger,
      wsl: runtime.wsl,
    });
    record.session = session;
    launchedSession = session;
    session.on('exit', ({ code, signal }) => {
      if (
        record.session !== session ||
        record.closing ||
        isQuitting ||
        record.status?.phase !== 'ready' ||
        record.window.isDestroyed()
      ) return;
      const output = session.recentOutput();
      record.error = new AppError('BACKEND_EXITED', 'The CARTA backend stopped unexpectedly.', {
        details: { code, output, signal },
      });
      logger.error('backend.unexpected-exit', { code, signal, backendOutput: lastLines(output) });
      void record.window.loadFile(path.join(__dirname, 'ui', 'loading.html')).then(() => {
        sendStatus(record, 'error', 'CARTA backend stopped', record.error.message, record.error.code);
      });
    });
    const connection = await session.start({
      backendArgs: record.request.backendArgs,
      baseDirectory,
    });
    if (generation !== record.generation || record.window.isDestroyed()) {
      await session.stop();
      return;
    }

    sendStatus(record, 'frontend', 'Opening CARTA', 'Loading the desktop interface…');
    const nativeResources = resourcePaths();
    const indexPath = path.join(nativeResources.bundle, 'share', 'carta', 'frontend', 'index.html');
    if (!fs.existsSync(indexPath)) {
      throw new AppError('FRONTEND_MISSING', 'The CARTA frontend payload is incomplete.');
    }
    await record.window.loadURL(buildFrontendUrl({
      authToken: connection.authToken,
      files: wslFiles,
      indexPath,
      port: connection.port,
    }));
    record.status = { phase: 'ready', title: 'CARTA', message: 'Ready', code: '' };
    reportRejectedPaths(record, translated.rejected);
    const smokeQuitDelay = Number(process.env.CARTA_SMOKE_AUTO_QUIT_MS);
    if (
      process.env.CARTA_SMOKE_MODE === '1' &&
      Number.isFinite(smokeQuitDelay) &&
      smokeQuitDelay > 0
    ) {
      setTimeout(() => app.quit(), smokeQuitDelay);
    }
  } catch (error) {
    // Stop this launch's backend even when the window closed or a retry
    // superseded it; otherwise a half-started backend would be orphaned.
    if (launchedSession) {
      await launchedSession.stop();
      if (record.session === launchedSession) record.session = undefined;
    }
    if (generation !== record.generation || record.window.isDestroyed()) return;
    record.error = asAppError(error);
    logger.error('window.launch-failed', {
      code: record.error.code,
      backendOutput: lastLines(record.error.details?.output),
    });
    sendStatus(
      record,
      'error',
      'CARTA could not start',
      record.error.message,
      record.error.code,
    );
  }
}

async function openFilesInRecord(record, nativePaths) {
  if (!record.session || record.status?.phase !== 'ready') {
    createCartaWindow({ ...record.request, files: nativePaths });
    return;
  }
  const runtime = await prepareRuntime(selectedDistro(record.request));
  const translated = await runtime.gateway.translateMany(nativePaths);
  if (translated.accepted.length > 0) {
    try {
      const result = await appendFiles(
        record.window.webContents,
        translated.accepted.map((item) => item.wslPath),
      );
      if (result.failures.length > 0) {
        void dialog.showMessageBox(record.window, {
          type: 'warning',
          title: 'Some files could not be opened',
          message: `${result.failures.length} file${result.failures.length === 1 ? '' : 's'} were rejected by CARTA.`,
        });
      }
    } catch (error) {
      const appError = asAppError(error);
      void dialog.showErrorBox('CARTA could not open the files', appError.message);
    }
  }
  reportRejectedPaths(record, translated.rejected);
}

function allowedLocalDirectories() {
  return [
    path.join(resourcePaths().bundle, 'share', 'carta', 'frontend'),
    path.join(__dirname, 'ui'),
  ];
}

function openExternally(url) {
  void shell.openExternal(url).catch((error) => {
    logger.warn('navigation.open-external-failed', { message: error.message });
  });
}

// CARTA frontend popouts (popout.html) stay in Electron; web links open in the
// user's browser; anything else is refused. Applied to popouts as well.
function installNavigationPolicy(window) {
  const contents = window.webContents;
  contents.setWindowOpenHandler(({ url }) => {
    const decision = classifyNavigation(url, allowedLocalDirectories());
    if (decision === 'allow') return { action: 'allow' };
    if (decision === 'external') openExternally(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event, url) => {
    const decision = classifyNavigation(url, allowedLocalDirectories());
    if (decision === 'allow') return;
    event.preventDefault();
    if (decision === 'external') openExternally(url);
  });
  contents.on('did-create-window', (child) => installNavigationPolicy(child));
}

function createCartaWindow(request) {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 640,
    show: false,
    backgroundColor: '#111720',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.js'),
      sandbox: true,
    },
  });
  installFullscreenEscape(window);
  const record = {
    closing: false,
    error: undefined,
    generation: 0,
    request,
    session: undefined,
    status: undefined,
    window,
  };
  const webContentsId = window.webContents.id;
  records.set(webContentsId, record);

  window.webContents.on('did-finish-load', () => {
    if (record.status) sendStatus(record, record.status.phase, record.status.title, record.status.message, record.status.code);
  });
  window.once('ready-to-show', () => window.show());
  // The CARTA frontend's telemetry service registers a beforeunload handler
  // that calls preventDefault(). While CARTA is quitting, honouring it would
  // make Electron cancel the quit after the backends are already stopped,
  // leaving a process with no usable windows. A prompt such as "save the
  // workspace?" belongs before requestQuit() starts the shutdown, while the
  // backends still run, not in beforeunload.
  window.webContents.on('will-prevent-unload', (event) => {
    logLifecycle('window.unload-prevented', { id: window.id, ignored: isQuitting });
    if (isQuitting) event.preventDefault();
  });
  window.on('close', (event) => {
    if (record.closing || isQuitting) return;
    event.preventDefault();
    record.closing = true;
    // Invalidate any launch still in flight so it stops instead of starting
    // a backend for a window that is going away.
    record.generation += 1;
    void Promise.resolve(record.session?.stop()).finally(() => {
      if (!window.isDestroyed()) window.destroy();
    });
  });
  window.on('closed', () => {
    records.delete(webContentsId);
    void record.session?.stop();
    logLifecycle('window.closed');
  });
  installNavigationPolicy(window);

  if (request.inspect) window.webContents.openDevTools({ mode: 'detach' });
  void window.loadFile(path.join(__dirname, 'ui', 'loading.html')).then(() => launchRecord(record));
  return window;
}

function closeFocusedCartaWindow() {
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && records.has(focused.webContents.id)) focused.close();
}

function installMenu() {
  const name = app.name;

  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: name,
      submenu: [
        {
          label: 'New CARTA Window',
          accelerator: 'Ctrl+N',
          click: () => createCartaWindow({ backendArgs: [], files: [], inspect: false }),
        },
        { type: 'separator' },
        {
          label: 'Check for Updates...',
          click: () => { void updateManager?.check({ manual: true }); },
        },
        { type: 'separator' },
        {
          label: 'Toggle Full Screen',
          accelerator: 'F11',
          click: () => toggleFullscreen(BrowserWindow.getFocusedWindow()),
        },
        { type: 'separator' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        {
          label: 'Close Window',
          accelerator: 'Ctrl+W',
          click: closeFocusedCartaWindow,
        },
        {
          label: `Quit ${name}`,
          accelerator: 'Ctrl+Q',
          click: () => {
            logLifecycle('app.quit-requested');
            void requestQuit({
              app,
              dialog,
              parentWindow: BrowserWindow.getFocusedWindow(),
              windowCount: records.size,
            });
          },
        },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'delete' },
        { type: 'separator' },
        { role: 'selectall' },
      ],
    },
  ]));
}

function installIpc() {
  ipcMain.handle('carta:drop-files', async (event, nativePaths) => {
    const record = records.get(event.sender.id);
    if (
      !record ||
      event.senderFrame !== event.sender.mainFrame ||
      !Array.isArray(nativePaths) ||
      nativePaths.length === 0 ||
      nativePaths.length > 1_000
    ) return;
    if (nativePaths.some((candidate) => typeof candidate !== 'string' || candidate.length > 32_768)) return;
    try {
      await openFilesInRecord(record, nativePaths);
    } catch (error) {
      dialog.showErrorBox('CARTA could not open the files', asAppError(error).message);
    }
  });
  ipcMain.handle('carta:retry', async (event) => {
    const record = records.get(event.sender.id);
    if (record) await launchRecord(record);
  });
  ipcMain.handle('carta:copy-diagnostics', (event) => {
    const record = records.get(event.sender.id);
    if (record) clipboard.writeText(diagnosticText(record));
  });
  ipcMain.handle('carta:open-help', () => shell.openExternal('https://learn.microsoft.com/windows/wsl/install'));
}

let initialRequest;
let initialError;
try {
  initialRequest = parseDesktopArguments(process.argv, { isPackaged: app.isPackaged });
} catch (error) {
  initialError = asAppError(error, 'INVALID_ARGUMENT');
  initialRequest = { backendArgs: [], files: [], inspect: false };
}

// Forward the launching process's own argv and cwd: the argv Electron passes to
// 'second-instance' can carry Chromium switches, and relative file arguments
// must resolve against the directory the user launched from.
const hasSingleInstanceLock = app.requestSingleInstanceLock({
  argv: process.argv,
  cwd: process.cwd(),
});
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv, workingDirectory, additionalData) => {
    logLifecycle('app.second-instance', { quitCleanupStarted });
    try {
      const forwardedArgv = Array.isArray(additionalData?.argv) ? additionalData.argv : argv;
      const forwardedCwd = typeof additionalData?.cwd === 'string' ? additionalData.cwd : workingDirectory;
      const request = parseDesktopArguments(forwardedArgv, { isPackaged: app.isPackaged });
      request.files = resolveRequestFiles(request.files, forwardedCwd);
      createCartaWindow(request);
    } catch (error) {
      void dialog.showErrorBox('CARTA could not open the request', asAppError(error).message);
    }
  });

  app.whenReady().then(() => {
    logger = createLogger(path.join(app.getPath('userData'), 'logs'));
    logger.info('app.started', { pid: process.pid, version: app.getVersion() });
    const { autoUpdater, CancellationToken } = require('electron-updater');
    const getParentWindow = () => BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
    updateManager = new UpdateManager({
      appVersion: app.getVersion(),
      autoUpdater,
      beforeInstall: prepareToInstall,
      onInstallFailed: recoverFromFailedInstall,
      createCancellationToken: () => new CancellationToken(),
      dialog,
      downloadOnly: process.env.CARTA_UPDATE_TEST_DOWNLOAD_ONLY === '1',
      feedUrl: process.env.CARTA_UPDATE_URL,
      getParentWindow,
      installerBridge: createInstallerBridge({ BrowserWindow }),
      isPackaged: app.isPackaged,
      logger,
      progress: createUpdateProgress({ BrowserWindow, getParentWindow }),
      quit: () => app.quit(),
      stateStore: createUpdateStateStore(app.getPath('userData')),
    });
    installMenu();
    installIpc();
    if (initialError) {
      void dialog.showErrorBox('Invalid CARTA command line', initialError.message);
    }
    createCartaWindow(initialRequest);
    updateManager.start();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createCartaWindow({ backendArgs: [], files: [], inspect: false });
    }
  });

  app.on('before-quit', (event) => {
    logLifecycle('app.before-quit', { quitCleanupStarted });
    if (quitCleanupStarted) return;
    event.preventDefault();
    void prepareToQuit().finally(() => {
      logLifecycle('app.quit-cleanup-done');
      app.quit();
    });
  });

  app.on('window-all-closed', () => {
    logLifecycle('app.window-all-closed', { quitCleanupStarted });
    // During a quit the last window can close after Electron has already
    // given up on that quit attempt, so finish quitting once cleanup is done.
    if (!quitCleanupStarted) app.quit();
    else void prepareToQuit().finally(() => app.quit());
  });

  app.on('will-quit', () => logLifecycle('app.will-quit'));
  app.on('quit', (_event, exitCode) => logger?.info('app.quit', { exitCode }));
}
