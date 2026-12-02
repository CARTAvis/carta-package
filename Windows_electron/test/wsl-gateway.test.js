'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  decodeWslOutput,
  parseDistroNames,
  parseDistroVersion,
  WslGateway,
} = require('../src/modules/wsl-gateway');

test('decodes UTF-16LE output emitted by wsl.exe', () => {
  const output = Buffer.from('\uFEFFUbuntu\r\n', 'utf16le');
  assert.equal(decodeWslOutput(output), 'Ubuntu\r\n');
});

test('parses distro names and an exact version row', () => {
  assert.deepEqual(parseDistroNames(' Ubuntu\r\nUbuntu-24.04\r\n'), ['Ubuntu', 'Ubuntu-24.04']);
  const table = '  NAME             STATE           VERSION\r\n* Ubuntu           Running         2\r\n  Ubuntu-24.04     Stopped         2\r\n';
  assert.equal(parseDistroVersion(table, 'Ubuntu'), 2);
});

test('preflight verifies distro, WSL version, and architecture', async () => {
  const calls = [];
  const run = async (_file, args) => {
    calls.push(args);
    if (args.includes('--quiet')) return buffers('Ubuntu\r\n');
    if (args.includes('--verbose')) return buffers('  NAME      STATE      VERSION\r\n* Ubuntu    Running    2\r\n');
    return buffers('x86_64\n');
  };
  const gateway = new WslGateway({ run });
  assert.deepEqual(await gateway.preflight(), { architecture: 'x86_64', distro: 'Ubuntu', version: 2 });
  assert.equal(calls.length, 3);
});

// The notices wsl.exe prints (UTF-16LE) when the platform has no distro.
const NO_DISTROS_ZH_TW = 'Windows 子系統 Linux 版 沒有已安裝的發佈。\r\n您可以使用下列指示安裝發佈以解決此問題:\r\n\r\n'
  + '使用 『wsl.exe --list --online’ 列出可用的發佈\r\n和 『wsl.exe --install <Distro>』 來安裝。\r\n';
const NO_DISTROS_EN = 'Windows Subsystem for Linux has no installed distributions.\r\n'
  + "You can resolve this by installing a distribution with the instructions below:\r\n\r\n"
  + "Use 'wsl.exe --list --online' to list available distributions\r\nand 'wsl.exe --install <Distro>' to install.\r\n";
const NOT_INSTALLED_EN = "Windows Subsystem for Linux is not installed. You can install by running 'wsl.exe --install'.\r\n"
  + 'For more information please visit https://aka.ms/wslinstall\r\n';

function wslFailure(stdout, exitCode = 4294967295) {
  return Object.assign(new Error('Command failed: wsl.exe --list --quiet'), {
    code: exitCode,
    stderr: Buffer.alloc(0),
    stdout: Buffer.from(stdout, 'utf16le'),
  });
}

for (const [label, notice] of [['Traditional Chinese', NO_DISTROS_ZH_TW], ['English', NO_DISTROS_EN]]) {
  test(`a platform with no distro (${label}, non-zero exit) asks for the Ubuntu install command`, async () => {
    const gateway = new WslGateway({ run: async () => { throw wslFailure(notice); } });
    await assert.rejects(gateway.preflight(), (error) => {
      assert.equal(error.code, 'WSL_DISTRO_NOT_FOUND');
      assert.match(error.message, /wsl --install -d Ubuntu/u);
      assert.deepEqual(error.details.installedDistros, []);
      return true;
    });
  });
}

test('a no-distro notice with a zero exit code is not read as distro names', async () => {
  const run = async () => ({ stdout: Buffer.from(NO_DISTROS_EN, 'utf16le'), stderr: Buffer.alloc(0) });
  await assert.rejects(new WslGateway({ run }).preflight(), (error) => {
    assert.equal(error.code, 'WSL_DISTRO_NOT_FOUND');
    assert.deepEqual(error.details.installedDistros, []);
    return true;
  });
});

test('a missing WSL platform names the install command and keeps the output for diagnostics', async () => {
  const gateway = new WslGateway({ run: async () => { throw wslFailure(NOT_INSTALLED_EN, 1); } });
  await assert.rejects(gateway.preflight(), (error) => {
    assert.equal(error.code, 'WSL_COMMAND_FAILED');
    assert.match(error.message, /WSL 2 is not installed.*wsl --install -d Ubuntu/u);
    assert.match(error.details.stdout, /not installed/u);
    return true;
  });
});

test('a different distro name is used in the install command', async () => {
  const run = async () => buffers('Ubuntu-24.04\r\n');
  await assert.rejects(new WslGateway({ distro: 'Debian', run }).preflight(), (error) => {
    assert.equal(error.code, 'WSL_DISTRO_NOT_FOUND');
    assert.match(error.message, /wsl --install -d Debian/u);
    assert.deepEqual(error.details.installedDistros, ['Ubuntu-24.04']);
    return true;
  });
});

test('a WSL 1 distro names the conversion command', async () => {
  const run = async (_file, args) => (args.includes('--quiet')
    ? buffers('Ubuntu\r\n')
    : buffers('  NAME      STATE      VERSION\r\n* Ubuntu    Stopped    1\r\n'));
  await assert.rejects(new WslGateway({ run }).preflight(), (error) => {
    assert.equal(error.code, 'WSL_VERSION_UNSUPPORTED');
    assert.match(error.message, /wsl --set-version Ubuntu 2/u);
    return true;
  });
});

function buffers(stdout, stderr = '') {
  return { stdout: Buffer.from(stdout), stderr: Buffer.from(stderr) };
}
