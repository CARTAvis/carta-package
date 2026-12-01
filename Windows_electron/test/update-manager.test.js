'use strict';

const { EventEmitter } = require('node:events');
const test = require('node:test');
const assert = require('node:assert/strict');
const { UpdateManager, messageOf } = require('../src/modules/update-manager');

function createProgress() {
  return {
    closed: false,
    errors: [],
    opened: [],
    progress: [],
    callbacks: undefined,
    close() {
      this.closed = true;
    },
    isOpen() {
      return !this.closed && this.opened.length > 0;
    },
    open(options) {
      this.closed = false;
      this.callbacks = options;
      this.opened.push(options);
    },
    showDownloading() {
      this.closed = false;
    },
    showError(message) {
      this.errors.push(message);
    },
    update(progress) {
      this.progress.push(progress);
    },
  };
}

function createStateStore() {
  let remindAfter;
  let skippedVersion;
  return {
    clearRemindAfter() {
      remindAfter = undefined;
    },
    clearSkippedVersion() {
      skippedVersion = undefined;
    },
    getRemindAfter() {
      return remindAfter;
    },
    getSkippedVersion() {
      return skippedVersion;
    },
    setRemindAfter(value) {
      remindAfter = value;
    },
    setSkippedVersion(value) {
      skippedVersion = value;
    },
  };
}

function fixture(overrides = {}) {
  const updater = new EventEmitter();
  updater.checkForUpdates = async () => {
    updater.checkCalls = (updater.checkCalls || 0) + 1;
    return { updateInfo: { version: '6.0.1' } };
  };
  updater.downloadUpdate = async (token) => {
    updater.downloadCalls = (updater.downloadCalls || 0) + 1;
    updater.downloadArgs = [token];
  };
  updater.quitAndInstall = (...args) => { updater.quitArgs = args; };
  updater.setFeedURL = (value) => { updater.feed = value; };
  const messages = [];
  const logs = [];
  const progress = createProgress();
  const stateStore = createStateStore();
  const responses = [...(overrides.responses || [])];
  const timers = [];
  const manager = new UpdateManager({
    appVersion: '6.0.0',
    autoUpdater: updater,
    beforeInstall: async () => { updater.cleanedUp = true; },
    createCancellationToken: () => ({
      cancel() { updater.cancelled = true; },
    }),
    dialog: {
      showMessageBox: async (...args) => {
        const options = args.at(-1);
        messages.push(options);
        return { response: responses.shift() ?? 1 };
      },
    },
    feedUrl: 'http://127.0.0.1:8080',
    isPackaged: true,
    logger: Object.fromEntries(['info', 'warn', 'error'].map((level) => [
      level,
      (event, fields) => logs.push({ event, fields }),
    ])),
    progress,
    scheduleTimeout: (callback, delay) => {
      const timer = { callback, delay, unref() {} };
      timers.push(timer);
      return timer;
    },
    clearTimeout: (timer) => { timer.cleared = true; },
    stateStore,
    ...overrides,
  });
  return { logs, manager, messages, progress, stateStore, timers, updater };
}

test('configures packaged updates and a generic test feed', () => {
  const { manager, timers, updater } = fixture();
  assert.equal(manager.start(), true);
  assert.deepEqual(updater.feed, { provider: 'generic', url: 'http://127.0.0.1:8080' });
  assert.equal(updater.autoDownload, false);
  assert.equal(updater.autoInstallOnAppQuit, true);
  assert.equal(updater.allowDowngrade, false);
  assert.equal(updater.disableWebInstaller, true);
  assert.deepEqual(timers.map((timer) => timer.delay), [5_000]);
});

test('manual check cancels the delayed initial check', async () => {
  const { manager, timers, updater } = fixture();
  manager.start();

  await manager.check({ manual: true });
  if (!timers[0].cleared) timers[0].callback();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(timers[0].cleared, true);
  assert.equal(updater.checkCalls, 1);
});

test('uses the CARTAvis/carta GitHub feed by default', () => {
  const { manager, updater } = fixture({ feedUrl: undefined });
  manager.start();
  assert.deepEqual(updater.feed, { provider: 'github', owner: 'CARTAvis', repo: 'carta' });
});

test('manual check reports that the installed version is current', async () => {
  const { manager, messages, updater } = fixture();
  manager.start();
  const checking = manager.check({ manual: true });
  updater.emit('update-not-available', { version: '6.0.0' });
  await checking;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(messages.at(-1).title, 'CARTA is up to date');
});

test('update available asks before starting the download', async () => {
  const { manager, messages, progress, updater } = fixture({ responses: [0] });
  manager.start();
  await manager.onUpdateAvailable({ version: '6.0.1' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(messages[0].buttons, ['Update', 'Remind me in 7 days', 'Skip this version']);
  assert.equal(updater.downloadArgs.length, 1);
  assert.equal(progress.opened.length, 1);
});

test('remind-later and skip-version suppress automatic prompts', async () => {
  const reminded = fixture({ responses: [1] });
  reminded.manager.start();
  await reminded.manager.onUpdateAvailable({ version: '6.0.1' });
  assert.ok(reminded.stateStore.getRemindAfter() instanceof Date);
  await reminded.manager.onUpdateAvailable({ version: '6.0.1' });
  assert.equal(reminded.messages.length, 1);

  const skipped = fixture({ responses: [2] });
  skipped.manager.start();
  await skipped.manager.onUpdateAvailable({ version: '6.0.1' });
  assert.equal(skipped.stateStore.getSkippedVersion(), '6.0.1');
  await skipped.manager.onUpdateAvailable({ version: '6.0.1' });
  assert.equal(skipped.messages.length, 1);
});

test('manual check clears remind and skip suppression', async () => {
  const { manager, stateStore, updater } = fixture();
  manager.start();
  stateStore.setRemindAfter(new Date(Date.now() + 86_400_000));
  stateStore.setSkippedVersion('6.0.1');
  const checking = manager.check({ manual: true });
  updater.emit('update-not-available', { version: '6.0.0' });
  await checking;
  assert.equal(stateStore.getRemindAfter(), undefined);
  assert.equal(stateStore.getSkippedVersion(), undefined);
});

test('downloaded update can be deferred until the next app exit', async () => {
  const { manager, messages, progress, updater } = fixture({ responses: [1] });
  manager.start();
  await manager.onUpdateDownloaded({ version: '6.0.1' });
  assert.equal(messages.at(-1).title, 'CARTA update ready');
  assert.equal(updater.cleanedUp, undefined);
  assert.equal(updater.quitArgs, undefined);
  assert.equal(progress.closed, true);
  assert.equal(updater.autoInstallOnAppQuit, true);
});

test('restart now cleans WSL sessions before quitAndInstall', async () => {
  const { manager, updater } = fixture({ responses: [0] });
  manager.start();
  await manager.onUpdateDownloaded({ version: '6.0.1' });
  assert.equal(updater.cleanedUp, true);
  assert.deepEqual(updater.quitArgs, [false, true]);
});

test('download progress reaches the progress UI and failed downloads offer retry', async () => {
  const { manager, progress, updater } = fixture({ responses: [0] });
  manager.start();
  await manager.onUpdateAvailable({ version: '6.0.1' });
  manager.onDownloadProgress({ percent: 42, transferred: 4, total: 10 });
  assert.equal(progress.progress.at(-1).percent, 42);
  manager.showDownloadError(new Error('network failed'));
  assert.match(progress.errors.at(-1), /network failed/u);
  progress.callbacks.onRetry();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(updater.downloadCalls, 2);
});

test('cancelling a download cancels its token and returns to the update prompt', async () => {
  const { manager, messages, progress, updater } = fixture({ responses: [0, 1] });
  manager.start();
  await manager.onUpdateAvailable({ version: '6.0.1' });
  progress.callbacks.onCancel();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(updater.cancelled, true);
  assert.equal(progress.closed, true);
  assert.equal(messages.at(-1).buttons[0], 'Update');
});

test('development builds explain why update checks are disabled', async () => {
  const { manager, messages } = fixture({ isPackaged: false });
  assert.equal(manager.start(), false);
  await manager.check({ manual: true });
  assert.equal(messages.at(-1).title, 'Updates unavailable');
});

test('download-only smoke mode never installs the downloaded update', async () => {
  const { manager, messages, updater } = fixture({ downloadOnly: true });
  manager.start();
  await manager.onUpdateDownloaded({ version: '6.0.1' });
  assert.equal(updater.autoInstallOnAppQuit, false);
  assert.equal(updater.quitArgs, undefined);
  assert.equal(messages.length, 0);
});

test('updater logs redact user profiles and URL tokens', () => {
  const message = messageOf([
    'download C:\\Users\\ACDC\\AppData\\Local\\update.exe?token=secret&channel=latest',
  ]);
  assert.equal(message.includes('ACDC'), false);
  assert.equal(message.includes('secret'), false);
  assert.match(message, /%USERPROFILE%/u);
  assert.match(message, /token=\[REDACTED\]/u);
});

test('a cancelled download does not swallow the next manual check error', async () => {
  const { manager, messages, progress, updater } = fixture({ responses: [0, 1] });
  manager.start();
  await manager.onUpdateAvailable({ version: '6.0.1' });
  progress.callbacks.onCancel();
  await new Promise((resolve) => setImmediate(resolve));
  updater.checkForUpdates = async () => { throw new Error('offline'); };
  await manager.check({ manual: true });
  assert.equal(messages.at(-1).title, 'Update check failed');
});

test('a failed install restores the app before reporting the failure', async () => {
  let recovered = false;
  const { manager, messages, updater } = fixture({
    onInstallFailed: () => { recovered = true; },
    responses: [0],
  });
  updater.quitAndInstall = () => { throw new Error('installer missing'); };
  manager.start();
  await manager.onUpdateDownloaded({ version: '6.0.1' });
  assert.equal(recovered, true);
  assert.equal(messages.at(-1).title, 'CARTA update failed');
});

test('a download failure after the progress window closed is shown in a dialog', async () => {
  const { manager, messages, progress } = fixture();
  manager.start();
  progress.showError = () => false;
  manager.showDownloadError(new Error('sha512 checksum mismatch'));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(messages.at(-1).title, 'Unable to download update');
  assert.match(messages.at(-1).detail, /checksum/u);
});

test('restart now shows the bridge, waits for the installer window, then quits', async () => {
  const steps = [];
  let launchOptions;
  const { manager, updater } = fixture({
    beforeInstall: async () => { steps.push('cleanup'); },
    installerBridge: {
      close() { steps.push('bridge-closed'); },
      show: async ({ version }) => { steps.push(`bridge ${version}`); },
    },
    launchInstaller: async (options) => {
      launchOptions = options;
      steps.push('launch');
      return { outcome: 'visible', pid: 42 };
    },
    quit: () => { steps.push('quit'); },
    responses: [0],
  });
  manager.start();
  await manager.onUpdateDownloaded({ version: '6.0.1', downloadedFile: String.raw`C:\updates\CARTA-6.0.1.exe` });
  assert.deepEqual(steps, ['bridge 6.0.1', 'cleanup', 'launch', 'quit']);
  assert.equal(launchOptions.installerPath, String.raw`C:\updates\CARTA-6.0.1.exe`);
  assert.deepEqual(launchOptions.args, ['--updated', '--force-run']);
  // The installer is already running; quitting must not start a second copy.
  assert.equal(updater.autoInstallOnAppQuit, false);
  assert.equal(updater.quitArgs, undefined);
});

test('an installer that fails to open keeps CARTA running and reports it', async () => {
  let recovered = false;
  let quit = false;
  let bridgeClosed = false;
  const { manager, messages, updater } = fixture({
    installerBridge: { close() { bridgeClosed = true; }, show: async () => {} },
    launchInstaller: async () => {
      throw Object.assign(new Error('The installer closed before it opened (exit code 2).'), {
        code: 'INSTALLER_EXITED',
      });
    },
    onInstallFailed: () => { recovered = true; },
    quit: () => { quit = true; },
    responses: [0],
  });
  manager.start();
  await manager.onUpdateDownloaded({ version: '6.0.1', downloadedFile: String.raw`C:\updates\CARTA.exe` });
  assert.equal(bridgeClosed, true);
  assert.equal(recovered, true);
  assert.equal(quit, false);
  assert.equal(updater.autoInstallOnAppQuit, true);
  assert.equal(messages.at(-1).title, 'CARTA update failed');
});

test('without PowerShell the update falls back to electron-updater', async () => {
  const { manager, updater } = fixture({
    installerBridge: { close() {}, show: async () => {} },
    launchInstaller: async () => { throw Object.assign(new Error('spawn powershell.exe ENOENT'), { code: 'ENOENT' }); },
    responses: [0],
  });
  manager.start();
  await manager.onUpdateDownloaded({ version: '6.0.1', downloadedFile: String.raw`C:\updates\CARTA.exe` });
  assert.deepEqual(updater.quitArgs, [false, true]);
});
