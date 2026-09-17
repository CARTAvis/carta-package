'use strict';

const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { AppError } = require('./app-error');

const execFilePromise = promisify(execFile);

function decodeWslOutput(value) {
  if (typeof value === 'string') return value.replaceAll('\u0000', '').replace(/^\uFEFF/, '');
  if (!Buffer.isBuffer(value)) return String(value || '');

  let zeroes = 0;
  for (let index = 1; index < value.length; index += 2) {
    if (value[index] === 0) zeroes += 1;
  }
  const likelyUtf16 = value.length > 2 && zeroes / Math.ceil(value.length / 2) > 0.3;
  return value.toString(likelyUtf16 ? 'utf16le' : 'utf8').replaceAll('\u0000', '').replace(/^\uFEFF/, '');
}

function parseDistroNames(output) {
  return decodeWslOutput(output)
    .split(/\r?\n/u)
    .map((line) => line.replace(/^\s*\*?\s*/u, '').trim())
    .filter(Boolean);
}

function parseDistroVersion(output, distro) {
  const target = distro.toLocaleLowerCase();
  const line = decodeWslOutput(output)
    .split(/\r?\n/u)
    .map((candidate) => candidate.replaceAll('\u0000', '').replace(/^\s*\*?\s*/u, '').trim())
    .find((candidate) => candidate.split(/\s+/u)[0]?.toLocaleLowerCase() === target);
  if (!line) return undefined;
  const match = line.match(/\s+(\d+)\s*$/u);
  return match ? Number(match[1]) : undefined;
}

class WslGateway {
  constructor({ distro = 'Ubuntu', run = execFilePromise, timeoutMs = 15_000 } = {}) {
    this.distro = distro;
    this.run = run;
    this.timeoutMs = timeoutMs;
  }

  async runWsl(arguments_, options = {}) {
    try {
      const result = await this.run('wsl.exe', arguments_, {
        encoding: 'buffer',
        maxBuffer: 4 * 1024 * 1024,
        timeout: options.timeoutMs || this.timeoutMs,
        windowsHide: true,
      });
      return {
        stderr: decodeWslOutput(result.stderr).trim(),
        stdout: decodeWslOutput(result.stdout).trim(),
      };
    } catch (error) {
      throw new AppError('WSL_COMMAND_FAILED', options.failureMessage || 'A WSL command failed.', {
        cause: error,
        details: {
          exitCode: error.code,
          stderr: decodeWslOutput(error.stderr).trim(),
        },
      });
    }
  }

  async exec(command, args = [], options = {}) {
    return this.runWsl(['--distribution', this.distro, '--exec', command, ...args], options);
  }

  async preflight() {
    const quiet = await this.runWsl(['--list', '--quiet'], {
      failureMessage: 'WSL is unavailable. Install WSL 2 and Ubuntu before starting CARTA.',
    });
    const distros = parseDistroNames(quiet.stdout);
    const selected = distros.find((name) => name.toLocaleLowerCase() === this.distro.toLocaleLowerCase());
    if (!selected) {
      throw new AppError('WSL_DISTRO_NOT_FOUND', `WSL distro "${this.distro}" is not installed.`, {
        details: { installedDistros: distros },
      });
    }

    const verbose = await this.runWsl(['--list', '--verbose'], {
      failureMessage: 'Unable to inspect the installed WSL distros.',
    });
    const version = parseDistroVersion(verbose.stdout, selected);
    if (version !== 2) {
      throw new AppError('WSL_VERSION_UNSUPPORTED', `WSL distro "${selected}" must use WSL 2.`, {
        details: { version },
      });
    }

    const architecture = (await this.exec('uname', ['-m'])).stdout;
    if (architecture !== 'x86_64') {
      throw new AppError('WSL_ARCH_UNSUPPORTED', `WSL architecture "${architecture}" is unsupported.`);
    }

    return { architecture, distro: selected, version };
  }

  async windowsToWslPath(nativePath) {
    const result = await this.exec('wslpath', ['-a', '-u', nativePath], {
      failureMessage: 'Unable to translate a Windows path into a WSL path.',
    });
    if (!result.stdout.startsWith('/')) {
      throw new AppError('PATH_TRANSLATION_FAILED', 'WSL returned an invalid POSIX path.');
    }
    return result.stdout;
  }

  async pathExists(wslPath) {
    try {
      await this.exec('test', ['-e', wslPath]);
      return true;
    } catch (error) {
      if (error instanceof AppError && error.details.exitCode === 1) return false;
      throw error;
    }
  }
}

module.exports = {
  WslGateway,
  decodeWslOutput,
  parseDistroNames,
  parseDistroVersion,
};
