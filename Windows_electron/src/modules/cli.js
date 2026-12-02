'use strict';

const nodePath = require('node:path');
const { AppError } = require('./app-error');

const DESKTOP_FLAGS = new Set(['--inspect']);
// The NSIS installer relaunches CARTA with --updated after an update
// (app-builder-lib templates/nsis/common.nsh, StartApp). It carries no
// meaning for CARTA, so accept and ignore it.
const IGNORED_FLAGS = new Set(['--updated']);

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

    if (IGNORED_FLAGS.has(argument)) continue;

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

// Relative Windows paths must resolve against the directory of the process
// that received them. A second instance forwards its own working directory,
// which differs from the primary instance's cwd.
function resolveRequestFiles(files, workingDirectory) {
  if (!workingDirectory) return files;
  return files.map((file) => {
    if (/^[a-z]:[\\/]/iu.test(file) || file.startsWith('/') || file.startsWith('\\')) return file;
    return nodePath.win32.resolve(workingDirectory, file);
  });
}

module.exports = { parseDesktopArguments, resolveRequestFiles };
