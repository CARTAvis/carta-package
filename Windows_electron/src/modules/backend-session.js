'use strict';

const { EventEmitter } = require('node:events');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { AppError } = require('./app-error');

const URL_PORT_PATTERN = /https?:\/\/[^\s/:]+:(\d+)/iu;
const PROCESS_GROUP_PATTERN = /^CARTA_BACKEND_PID=(\d+)\r?$/mu;
const MANAGED_BACKEND_OPTIONS = new Set([
  '--browser',
  '--debug_no_auth',
  '--exit_timeout',
  '--frontend_folder',
  '--host',
  '--initial_timeout',
  '--port',
  '-p',
]);

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function requestOnce(url) {
  return new Promise((resolve) => {
    const request = http.get(url, { timeout: 1_000 }, (response) => {
      response.resume();
      resolve(response.statusCode >= 200 && response.statusCode < 500);
    });
    request.on('timeout', () => {
      request.destroy();
      resolve(false);
    });
    request.on('error', () => resolve(false));
  });
}

async function waitForHttp(url, { timeoutMs = 30_000, intervalMs = 150 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await requestOnce(url)) return;
    await delay(intervalMs);
  }
  throw new AppError('BACKEND_READY_TIMEOUT', 'CARTA backend did not become ready in time.');
}

function waitForChildExit(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.removeListener('exit', onExit);
      resolve(false);
    }, timeoutMs);
    const onExit = () => {
      clearTimeout(timer);
      resolve(true);
    };
    child.once('exit', onExit);
  });
}

function validateBackendArgs(backendArgs) {
  for (const argument of backendArgs) {
    const option = argument.split('=', 1)[0];
    if (!argument.startsWith('-')) {
      throw new AppError('BACKEND_POSITIONAL_ARGUMENT_UNSUPPORTED', 'Backend positional arguments are managed by CARTA Desktop.');
    }
    if (MANAGED_BACKEND_OPTIONS.has(option)) {
      throw new AppError('BACKEND_OPTION_MANAGED', `Backend option ${option} is managed by CARTA Desktop.`);
    }
  }
}

class BackendSession extends EventEmitter {
  constructor({
    bundlePath,
    distro,
    launcherPath,
    logger,
    spawnProcess = spawn,
    waitUntilReady = waitForHttp,
    wsl,
  }) {
    super();
    this.bundlePath = bundlePath;
    this.distro = distro;
    this.launcherPath = launcherPath;
    this.logger = logger;
    this.spawnProcess = spawnProcess;
    this.waitUntilReady = waitUntilReady;
    this.wsl = wsl;
    this.authToken = randomUUID();
    this.child = undefined;
    this.backendProcessGroupId = undefined;
    this.port = undefined;
    this.stopPromise = undefined;
    this.outputTail = '';
  }

  // The last few KB of launcher/backend output, with the session token removed,
  // for logs and user-copied diagnostics.
  recentOutput() {
    return this.outputTail.replaceAll(this.authToken, '[REDACTED]');
  }

  async start({ backendArgs = [], baseDirectory }) {
    if (this.child) throw new AppError('SESSION_ALREADY_STARTED', 'The backend session is already started.');
    if (!baseDirectory.startsWith('/')) {
      throw new AppError('INVALID_BASE_DIRECTORY', 'CARTA base directory must be an absolute WSL path.');
    }
    validateBackendArgs(backendArgs);

    const wslArguments = [
      '--distribution',
      this.distro,
      '--exec',
      '/bin/sh',
      this.launcherPath,
      this.bundlePath,
      baseDirectory,
      ...backendArgs,
    ];
    const child = this.spawnProcess('wsl.exe', wslArguments, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child = child;
    child.stdin.end(`${this.authToken}\n`);

    this.logger?.info('backend.spawned', { distro: this.distro });

    return new Promise((resolve, reject) => {
      let settled = false;
      let readinessStarted = false;
      const startupTimer = setTimeout(() => {
        finishReject(new AppError('BACKEND_START_TIMEOUT', 'Timed out while starting CARTA backend.'));
      }, 35_000);

      const cleanupStartupListeners = () => {
        clearTimeout(startupTimer);
      };
      const finishReject = (error) => {
        if (settled) return;
        settled = true;
        cleanupStartupListeners();
        reject(error);
      };
      const maybeReady = () => {
        if (readinessStarted || !this.port || !this.backendProcessGroupId) return;
        readinessStarted = true;
        const httpUrl = `http://127.0.0.1:${this.port}/`;
        this.waitUntilReady(httpUrl)
          .then(() => {
            if (settled) return;
            settled = true;
            cleanupStartupListeners();
            this.logger?.info('backend.ready', { port: this.port });
            resolve({ authToken: this.authToken, port: this.port });
          })
          .catch(finishReject);
      };
      const inspectOutput = (chunk) => {
        const text = chunk.toString('utf8');
        this.outputTail = `${this.outputTail}${text}`.slice(-8_192);
        const groupMatch = this.outputTail.match(PROCESS_GROUP_PATTERN);
        if (!this.backendProcessGroupId && groupMatch) {
          const processGroupId = Number(groupMatch[1]);
          if (Number.isSafeInteger(processGroupId) && processGroupId > 1) {
            this.backendProcessGroupId = processGroupId;
          }
        }
        const portMatch = this.outputTail.match(URL_PORT_PATTERN);
        if (portMatch && !this.port) this.port = Number(portMatch[1]);
        maybeReady();
      };
      const onError = (error) => {
        if (!settled) {
          finishReject(new AppError('BACKEND_SPAWN_FAILED', error.message, { cause: error }));
        } else {
          this.logger?.error('backend.process-error', { code: error.code });
        }
      };
      const onExit = (code, signal) => {
        if (!settled) {
          finishReject(new AppError('BACKEND_EXITED_EARLY', 'CARTA backend exited before it became ready.', {
            details: {
              code,
              output: this.recentOutput(),
              signal,
            },
          }));
        }
        this.emit('exit', { code, signal });
      };

      child.stdout.on('data', inspectOutput);
      child.stderr.on('data', inspectOutput);
      child.once('error', onError);
      child.once('exit', onExit);
    });
  }

  async stop() {
    if (this.stopPromise) return this.stopPromise;
    this.stopPromise = this.stopInternal();
    return this.stopPromise;
  }

  async stopInternal() {
    const child = this.child;
    if (!child) return;

    const processGroupId = this.backendProcessGroupId;
    // The negative target is the process group created by this session's
    // setsid launcher; never search for or kill backends by name or port.
    if (processGroupId) {
      try {
        await this.wsl.exec('/bin/kill', ['-TERM', '--', `-${processGroupId}`], { timeoutMs: 5_000 });
      } catch {
        // The backend may already have exited.
      }
    }

    let exited = await waitForChildExit(child, 5_000);
    if (!exited && processGroupId) {
      try {
        await this.wsl.exec('/bin/kill', ['-KILL', '--', `-${processGroupId}`], { timeoutMs: 5_000 });
      } catch {
        // Fall through to terminating the attached wsl.exe process.
      }
      exited = await waitForChildExit(child, 2_000);
    }
    if (!exited) child.kill();
    this.logger?.info('backend.stopped', { forced: !exited });
  }
}

module.exports = { BackendSession, validateBackendArgs, waitForHttp };
