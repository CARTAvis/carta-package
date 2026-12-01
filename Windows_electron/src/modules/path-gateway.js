'use strict';

const nodePath = require('node:path');
const { AppError, asAppError } = require('./app-error');

const WSL_UNC_PATTERN = /^\\\\(?:wsl\$|wsl\.localhost)\\([^\\]+)(?:\\(.*))?$/iu;
const GENERIC_UNC_PATTERN = /^\\\\/u;
const WINDOWS_DRIVE_PATTERN = /^[a-z]:[\\/]/iu;
const DEFAULT_CONCURRENCY = 8;

class PathGateway {
  constructor({ wsl, resolveWindowsPath = nodePath.resolve } = {}) {
    if (!wsl) throw new TypeError('PathGateway requires a WslGateway.');
    this.wsl = wsl;
    this.resolveWindowsPath = resolveWindowsPath;
  }

  async translate(input, { mustExist = true } = {}) {
    if (typeof input !== 'string' || input.trim() === '') {
      throw new AppError('INVALID_PATH', 'The path is empty.');
    }

    const source = input;
    let wslPath;
    const wslUnc = source.match(WSL_UNC_PATTERN);
    if (wslUnc) {
      if (wslUnc[1].toLocaleLowerCase() !== this.wsl.distro.toLocaleLowerCase()) {
        throw new AppError(
          'WSL_DISTRO_PATH_MISMATCH',
          `The path belongs to WSL distro "${wslUnc[1]}", not "${this.wsl.distro}".`,
        );
      }
      wslPath = `/${(wslUnc[2] || '').split('\\').filter(Boolean).join('/')}`;
    } else if (source.startsWith('/')) {
      wslPath = nodePath.posix.normalize(source);
    } else {
      if (GENERIC_UNC_PATTERN.test(source)) {
        throw new AppError(
          'UNC_PATH_UNSUPPORTED',
          'SMB/UNC paths must already be mounted inside WSL and supplied as POSIX paths.',
        );
      }
      const absoluteWindowsPath = WINDOWS_DRIVE_PATTERN.test(source)
        ? nodePath.win32.normalize(source)
        : this.resolveWindowsPath(source);
      wslPath = await this.wsl.windowsToWslPath(absoluteWindowsPath);
    }

    if (!wslPath.startsWith('/')) {
      throw new AppError('PATH_TRANSLATION_FAILED', 'The translated path is not an absolute POSIX path.');
    }
    if (mustExist && !(await this.wsl.pathExists(wslPath))) {
      throw new AppError('PATH_NOT_FOUND', 'The path does not exist in the selected WSL distro.');
    }
    return wslPath;
  }

  async translateMany(inputs, { concurrency = DEFAULT_CONCURRENCY, ...options } = {}) {
    const translateOne = async (input) => {
      try {
        return { accepted: { input, wslPath: await this.translate(input, options) } };
      } catch (error) {
        const appError = asAppError(error, 'PATH_TRANSLATION_FAILED');
        return {
          rejected: {
            code: appError.code,
            input,
            message: appError.message,
          },
        };
      }
    };

    // Each translation spawns wsl.exe; bound the fan-out so a large drop does
    // not start hundreds of processes and trip the per-command timeout.
    const translated = new Array(inputs.length);
    let next = 0;
    const worker = async () => {
      while (next < inputs.length) {
        const index = next;
        next += 1;
        translated[index] = await translateOne(inputs[index]);
      }
    };
    const workerCount = Math.max(1, Math.min(concurrency, inputs.length));
    await Promise.all(Array.from({ length: workerCount }, worker));

    return {
      accepted: translated.flatMap((entry) => entry.accepted ? [entry.accepted] : []),
      rejected: translated.flatMap((entry) => entry.rejected ? [entry.rejected] : []),
    };
  }
}

module.exports = { PathGateway };
