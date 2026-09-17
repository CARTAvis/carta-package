'use strict';

const { AppError } = require('./app-error');

const DESKTOP_FLAGS = new Set(['--inspect']);

function parseDesktopArguments(argv, { isPackaged = false } = {}) {
  const args = argv.slice(isPackaged ? 1 : 2);
  const result = {
    backendArgs: [],
    files: [],
    inspect: false,
    wslDistro: undefined,
  };

  let backendMode = false;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (backendMode) {
      result.backendArgs.push(argument);
      continue;
    }

    if (argument === '--') {
      backendMode = true;
      continue;
    }

    if (DESKTOP_FLAGS.has(argument)) {
      result.inspect = true;
      continue;
    }

    if (argument === '--wsl-distro') {
      const value = args[index + 1];
      if (!value || value.startsWith('--')) {
        throw new AppError('INVALID_ARGUMENT', '--wsl-distro requires a distro name.');
      }
      result.wslDistro = value;
      index += 1;
      continue;
    }

    if (argument.startsWith('--wsl-distro=')) {
      const value = argument.slice('--wsl-distro='.length);
      if (!value) throw new AppError('INVALID_ARGUMENT', '--wsl-distro requires a distro name.');
      result.wslDistro = value;
      continue;
    }

    if (argument.startsWith('-')) {
      throw new AppError(
        'UNKNOWN_DESKTOP_ARGUMENT',
        `Unknown desktop option: ${argument}. Put CARTA backend options after --.`,
      );
    }

    result.files.push(argument);
  }

  return result;
}

module.exports = { parseDesktopArguments };
