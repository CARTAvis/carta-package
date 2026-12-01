'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { launchInstaller: defaultLaunchInstaller } = require('./installer-handoff');

const DEFAULT_INITIAL_CHECK_DELAY_MS = 5_000;
const REMIND_AFTER_DAYS = 7;
// Arguments electron-updater's NsisUpdater passes for a non-silent install
// that starts CARTA again afterwards.
const INSTALLER_ARGS = ['--updated', '--force-run'];

function dialogOptions(parent, options) {
  return parent ? [parent, options] : [options];
}

function messageOf(values) {
  const message = values.map((value) => {
    if (value instanceof Error) return value.message;
    if (typeof value === 'string') return value;
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }).join(' ');
  return message
    .replace(/[a-z]:\\Users\\[^\\\s"]+/giu, '%USERPROFILE%')
    .replace(/([?&](?:access_token|token)=)[^&\s]+/giu, '$1[REDACTED]')
    .replace(/(authorization[:=]\s*)\S+/giu, '$1[REDACTED]');
}

function normalizeVersion(version) {
  return String(version || '').replace(/^v/iu, '');
}

function createNoopProgress() {
  return {
    close() {},
    isOpen() { return false; },
    open() {},
    showDownloading() {},
    showError() {},
    update() {},
  };
}

function createNoopInstallerBridge() {
  return {
    close() {},
    show() { return Promise.resolve(); },
  };
}

function createUpdateStateStore(directory) {
  const statePath = path.join(directory, 'update-state.json');

  function read() {
    try {
      const value = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      return value && typeof value === 'object' ? value : {};
    } catch {
      return {};
    }
  }

  function write(value) {
    try {
      fs.mkdirSync(directory, { recursive: true });
      const temporaryPath = `${statePath}.tmp-${process.pid}`;
      fs.writeFileSync(temporaryPath, `${JSON.stringify(value)}\n`, 'utf8');
      fs.renameSync(temporaryPath, statePath);
    } catch {
      // Update preferences are optional; a failed preference write must not
      // prevent the application from checking or installing an update.
    }
  }

  return {
    clearRemindAfter() {
      const state = read();
      delete state.remindAfter;
      write(state);
    },
    clearSkippedVersion() {
      const state = read();
      delete state.skippedVersion;
      write(state);
    },
    getRemindAfter() {
      const value = read().remindAfter;
      if (!value) return undefined;
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? undefined : date;
    },
    getSkippedVersion() {
      return read().skippedVersion || undefined;
    },
    setRemindAfter(date) {
      const state = read();
      state.remindAfter = date.toISOString();
      write(state);
    },
    setSkippedVersion(version) {
      const state = read();
      state.skippedVersion = version;
      write(state);
    },
  };
}

class UpdateManager {
  constructor({
    appVersion,
    autoUpdater,
    beforeInstall,
    createCancellationToken = () => undefined,
    dialog,
    downloadOnly = false,
    feedUrl,
    getParentWindow = () => undefined,
    initialCheckDelayMs = DEFAULT_INITIAL_CHECK_DELAY_MS,
    installerBridge = createNoopInstallerBridge(),
    isPackaged,
    launchInstaller = defaultLaunchInstaller,
    logger,
    onInstallFailed = () => {},
    progress = createNoopProgress(),
    quit = () => {},
    clearTimeout = globalThis.clearTimeout,
    scheduleTimeout = setTimeout,
    stateStore = {
      clearRemindAfter() {},
      clearSkippedVersion() {},
      getRemindAfter() {},
      getSkippedVersion() {},
      setRemindAfter() {},
      setSkippedVersion() {},
    },
  }) {
    this.appVersion = appVersion;
    this.autoUpdater = autoUpdater;
    this.beforeInstall = beforeInstall;
    this.createCancellationToken = createCancellationToken;
    this.dialog = dialog;
    this.downloadOnly = downloadOnly;
    this.feedUrl = feedUrl;
    this.getParentWindow = getParentWindow;
    this.initialCheckDelayMs = initialCheckDelayMs;
    this.installerBridge = installerBridge;
    this.isPackaged = isPackaged;
    this.launchInstaller = launchInstaller;
    this.logger = logger;
    this.onInstallFailed = onInstallFailed;
    this.progress = progress;
    this.quit = quit;
    this.clearTimeout = clearTimeout;
    this.scheduleTimeout = scheduleTimeout;
    this.stateStore = stateStore;
    this.enabled = false;
    this.manualCheck = false;
    this.pendingUpdateInfo = undefined;
    this.downloadedVersion = undefined;
    this.cancellationToken = undefined;
    this.downloadPromise = undefined;
    this.downloadAttempt = 0;
    this.downloadInProgress = false;
    this.cancelRequested = false;
    this.availableDialogOpen = false;
    this.readyDialogOpen = false;
    this.lastProgressBucket = -1;
    this.initialCheckTimer = undefined;
  }

  start() {
    if (!this.isPackaged) {
      this.logger.info('updater.disabled', { reason: 'not-packaged' });
      return false;
    }

    const updaterLogger = {};
    for (const level of ['debug', 'info', 'warn', 'error']) {
      updaterLogger[level] = (...values) => this.logger[level === 'debug' ? 'info' : level](
        `updater.${level}`,
        { message: messageOf(values) },
      );
    }
    this.autoUpdater.logger = updaterLogger;
    this.autoUpdater.autoDownload = false;
    this.autoUpdater.autoInstallOnAppQuit = !this.downloadOnly;
    this.autoUpdater.autoRunAppAfterInstall = true;
    this.autoUpdater.allowDowngrade = false;
    this.autoUpdater.disableWebInstaller = true;
    this.autoUpdater.allowPrerelease = this.appVersion.includes('-')
      || process.env.CARTA_UPDATE_ALLOW_PRERELEASE === '1';
    if (process.env.CARTA_UPDATE_CHANNEL) this.autoUpdater.channel = process.env.CARTA_UPDATE_CHANNEL;
    if (this.feedUrl) {
      this.autoUpdater.setFeedURL({ provider: 'generic', url: this.feedUrl });
    } else {
      this.autoUpdater.setFeedURL({ provider: 'github', owner: 'CARTAvis', repo: 'carta' });
    }

    this.autoUpdater.on('checking-for-update', () => this.logger.info('updater.checking'));
    this.autoUpdater.on('update-available', (info) => {
      void this.onUpdateAvailable(info).catch((error) => this.onUnexpectedError(error));
    });
    this.autoUpdater.on('update-not-available', (info) => {
      void this.onUpdateNotAvailable(info).catch((error) => this.onUnexpectedError(error));
    });
    this.autoUpdater.on('download-progress', (progress) => this.onDownloadProgress(progress));
    this.autoUpdater.on('update-downloaded', (info) => {
      void this.onUpdateDownloaded(info).catch((error) => this.onUnexpectedError(error));
    });
    this.autoUpdater.on('error', (error) => {
      void this.onError(error).catch((unexpectedError) => this.onUnexpectedError(unexpectedError));
    });
    this.enabled = true;

    this.initialCheckTimer = this.scheduleTimeout(() => {
      this.initialCheckTimer = undefined;
      void this.check();
    }, this.initialCheckDelayMs);
    this.initialCheckTimer?.unref?.();
    return true;
  }

  async check({ manual = false } = {}) {
    if (!this.enabled) {
      if (manual) {
        await this.showMessage({
          type: 'info',
          title: 'Updates unavailable',
          message: 'Update checks are available only in an installed CARTA build.',
        });
      }
      return undefined;
    }

    if (manual) {
      this.cancelInitialCheck();
      this.clearSuppression();
      this.manualCheck = true;
    }
    if (this.downloadInProgress || this.readyDialogOpen) return undefined;
    // electron-updater does not emit 'error' for a cancelled download, so a
    // cancellation flag left from an earlier download must not swallow the
    // errors of this check.
    this.cancelRequested = false;

    try {
      return await this.autoUpdater.checkForUpdates();
    } catch (error) {
      await this.onError(error);
      return undefined;
    }
  }

  clearSuppression() {
    this.stateStore.clearSkippedVersion();
    this.stateStore.clearRemindAfter();
  }

  cancelInitialCheck() {
    if (!this.initialCheckTimer) return;
    this.clearTimeout(this.initialCheckTimer);
    this.initialCheckTimer = undefined;
  }

  async onUpdateAvailable(info) {
    const version = info?.version || 'update';
    this.logger.info('updater.available', { version });

    const skippedVersion = normalizeVersion(this.stateStore.getSkippedVersion());
    if (skippedVersion && skippedVersion === normalizeVersion(version)) {
      this.manualCheck = false;
      this.logger.info('updater.skipped', { version });
      return;
    }

    const remindAfter = this.stateStore.getRemindAfter();
    if (remindAfter && Date.now() < remindAfter.getTime()) {
      this.manualCheck = false;
      this.logger.info('updater.reminder-pending', { version });
      return;
    }

    if (this.availableDialogOpen || this.downloadInProgress || this.readyDialogOpen) return;

    this.pendingUpdateInfo = info;
    this.availableDialogOpen = true;
    try {
      const result = await this.showMessage({
        type: 'info',
        title: 'CARTA update available',
        message: `CARTA ${version} is available.`,
        detail: `Current version: ${this.appVersion}\nNew version: ${version}\n\nDownload and install the update?`,
        buttons: ['Update', 'Remind me in 7 days', 'Skip this version'],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      });
      if (result.response === 0) {
        this.stateStore.clearRemindAfter();
        this.progress.open({
          onCancel: () => this.cancelDownload(),
          onRetry: () => this.retryDownload(),
          version,
        });
        this.startDownload(info);
      } else if (result.response === 1) {
        const remindAfterDate = new Date(Date.now() + REMIND_AFTER_DAYS * 24 * 60 * 60 * 1_000);
        this.stateStore.setRemindAfter(remindAfterDate);
        this.logger.info('updater.remind-later', { version, remindAfter: remindAfterDate.toISOString() });
      } else if (result.response === 2) {
        this.stateStore.setSkippedVersion(normalizeVersion(version));
        this.logger.info('updater.skipped', { version });
      }
    } finally {
      this.availableDialogOpen = false;
      this.manualCheck = false;
    }
  }

  startDownload(info = this.pendingUpdateInfo) {
    if (!info || this.downloadInProgress) return;
    this.pendingUpdateInfo = info;
    this.cancelRequested = false;
    this.downloadInProgress = true;
    this.progress.showDownloading();
    const token = this.createCancellationToken();
    this.cancellationToken = token;
    const attempt = ++this.downloadAttempt;

    const promise = Promise.resolve()
      .then(() => this.autoUpdater.downloadUpdate(token))
      .catch((error) => {
        if (!this.cancelRequested) this.showDownloadError(error);
      })
      .finally(() => {
        if (attempt !== this.downloadAttempt) return;
        this.downloadPromise = undefined;
        this.downloadInProgress = false;
        this.cancellationToken = undefined;
      });
    this.downloadPromise = promise;
  }

  cancelDownload() {
    if (!this.pendingUpdateInfo || this.downloadedVersion || this.readyDialogOpen) return;
    this.cancelRequested = true;
    this.cancellationToken?.cancel?.();
    this.downloadAttempt += 1;
    this.downloadInProgress = false;
    this.cancellationToken = undefined;
    this.progress.close();
    this.logger.info('updater.download-cancelled');
    if (this.pendingUpdateInfo) {
      void this.onUpdateAvailable(this.pendingUpdateInfo).catch((error) => this.onUnexpectedError(error));
    }
  }

  retryDownload() {
    if (!this.pendingUpdateInfo) return;
    this.progress.showDownloading();
    this.startDownload(this.pendingUpdateInfo);
  }

  onDownloadProgress(progress) {
    const percent = Math.max(0, Math.min(100, Number(progress?.percent) || 0));
    const bucket = Math.floor(percent / 10) * 10;
    if (!Number.isNaN(bucket)) this.progress.update(progress);
    if (bucket !== this.lastProgressBucket) {
      this.lastProgressBucket = bucket;
      this.logger.info('updater.download-progress', { percent: bucket });
    }
  }

  async onUpdateNotAvailable(info) {
    this.logger.info('updater.current', { version: info?.version || this.appVersion });
    if (this.manualCheck) {
      this.manualCheck = false;
      await this.showMessage({
        type: 'info',
        title: 'CARTA is up to date',
        message: `You are using the latest version (${this.appVersion}).`,
      });
    }
  }

  async onUpdateDownloaded(info) {
    const version = info?.version || 'update';
    if (this.downloadedVersion === normalizeVersion(version)) return;
    this.downloadedVersion = normalizeVersion(version);
    this.downloadInProgress = false;
    this.cancellationToken = undefined;
    this.progress.close();
    this.logger.info('updater.downloaded', { version });
    if (this.downloadOnly) return;
    if (this.readyDialogOpen) return;

    this.readyDialogOpen = true;
    try {
      const result = await this.showMessage({
        type: 'info',
        title: 'CARTA update ready',
        message: `CARTA ${version} has been downloaded.`,
        detail: 'Restart CARTA now to install it, or choose Later to install it when CARTA next exits.',
        buttons: ['Restart now', 'Later'],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      });
      if (result.response !== 0) {
        this.logger.info('updater.install-deferred', { version });
        return;
      }

      try {
        await this.installDownloadedUpdate(version, info?.downloadedFile);
      } catch (error) {
        this.installerBridge.close();
        this.logger.error('updater.install-failed', {
          message: error instanceof Error ? error.message : String(error),
        });
        try {
          this.onInstallFailed();
        } catch (recoveryError) {
          void this.onUnexpectedError(recoveryError);
        }
        await this.showMessage({
          type: 'error',
          title: 'CARTA update failed',
          message: 'CARTA could not restart to install the update.',
          detail: error instanceof Error ? error.message : String(error),
        });
      }
    } finally {
      this.readyDialogOpen = false;
    }
  }

  // Shows a "Starting the installer" window, stops the backends, then quits
  // only once the installer's own window is up. Windows Defender can take ~10 s
  // to release a new, unsigned installer, and quitting first left the user
  // with nothing on screen in the meantime.
  async installDownloadedUpdate(version, installerPath) {
    await this.installerBridge.show({ version });
    await this.beforeInstall();
    if (!installerPath) {
      this.logger.warn('updater.handoff-unavailable', { reason: 'no-installer-path' });
      this.autoUpdater.quitAndInstall(false, true);
      return;
    }

    let result;
    try {
      result = await this.launchInstaller({
        installerPath,
        args: INSTALLER_ARGS,
        onStarted: (pid) => this.logger.info('updater.installer-started', { pid }),
      });
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
      // PowerShell is unavailable; let electron-updater start the installer.
      this.logger.warn('updater.handoff-unavailable', { reason: 'powershell-missing' });
      this.autoUpdater.quitAndInstall(false, true);
      return;
    }

    this.logger.info('updater.installer-handoff', result);
    // The installer is already running, so electron-updater must not start
    // another (silent) copy when CARTA quits.
    this.autoUpdater.autoInstallOnAppQuit = false;
    this.quit();
  }

  async onError(error) {
    if (this.cancelRequested) {
      this.cancelRequested = false;
      this.logger.info('updater.download-cancelled');
      return;
    }
    if (this.downloadInProgress || this.progress.isOpen()) {
      this.showDownloadError(error);
      return;
    }

    const message = error instanceof Error ? error.message : String(error);
    this.logger.error('updater.failed', { message });
    if (this.manualCheck) {
      this.manualCheck = false;
      await this.showMessage({
        type: 'error',
        title: 'Update check failed',
        message: 'CARTA could not check for updates.',
        detail: message,
      });
    }
  }

  showDownloadError(error) {
    const message = error instanceof Error ? error.message : String(error);
    this.downloadInProgress = false;
    this.cancellationToken = undefined;
    this.logger.error('updater.download-failed', { message });
    // The progress window may already be closed, e.g. the user closed it while
    // the finished download was being verified. Report the failure anyway.
    if (this.progress.showError(message) === false) {
      void this.showMessage({
        type: 'error',
        title: 'Unable to download update',
        message: 'CARTA could not download the update.',
        detail: message,
      }).catch((error) => this.onUnexpectedError(error));
    }
  }

  async onUnexpectedError(error) {
    const message = error instanceof Error ? error.message : String(error);
    this.logger.error('updater.unexpected-failure', { message });
  }

  showMessage(options) {
    return this.dialog.showMessageBox(...dialogOptions(this.getParentWindow(), options));
  }
}

module.exports = {
  UpdateManager,
  createUpdateStateStore,
  messageOf,
  normalizeVersion,
};
