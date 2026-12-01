'use strict';

const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const assert = require('node:assert/strict');
const test = require('node:test');
const { launchInstaller } = require('../src/modules/installer-handoff');

function fakeSpawn(lines, { exitCode = 0, error } = {}) {
  const calls = [];
  const spawn = (command, args, options) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.kill = () => { child.killed = true; };
    calls.push({ args, child, command, options });
    setImmediate(() => {
      if (error) {
        child.emit('error', error);
        return;
      }
      for (const line of lines) child.stdout.write(`${line}\r\n`);
      child.stdout.end();
      child.stdout.once('end', () => child.emit('close', exitCode));
    });
    return child;
  };
  return { calls, spawn };
}

function decodedScript(call) {
  return Buffer.from(call.args.at(-1), 'base64').toString('utf16le');
}

test('resolves once the installer shows its window and passes the path through the environment', async () => {
  const { calls, spawn } = fakeSpawn(['started 1234', 'visible']);
  const started = [];
  const result = await launchInstaller({
    args: ['--updated', '--force-run'],
    installerPath: String.raw`C:\Users\O'Brien & Co\AppData\Local\carta-updater\pending\CARTA.exe`,
    onStarted: (pid) => started.push(pid),
    spawn,
  });
  assert.deepEqual(result, { outcome: 'visible', pid: 1234 });
  assert.deepEqual(started, [1234]);
  assert.equal(calls[0].command, 'powershell.exe');
  // The path never appears in the command line, so quotes and & are safe.
  assert.equal(calls[0].options.env.CARTA_INSTALLER_PATH, String.raw`C:\Users\O'Brien & Co\AppData\Local\carta-updater\pending\CARTA.exe`);
  assert.equal(calls[0].options.env.CARTA_INSTALLER_ARGS, '--updated --force-run');
  assert.match(decodedScript(calls[0]), /MainWindowHandle/u);
});

test('a slow installer that is still starting counts as handed off', async () => {
  const { spawn } = fakeSpawn(['started 7', 'timeout']);
  assert.deepEqual(await launchInstaller({ installerPath: 'C:/x.exe', spawn }), { outcome: 'timeout', pid: 7 });
});

test('an installer that exits before opening is a failure', async () => {
  const { spawn } = fakeSpawn(['started 7', 'exited 2']);
  await assert.rejects(launchInstaller({ installerPath: 'C:/x.exe', spawn }), {
    code: 'INSTALLER_EXITED',
    message: /exit code 2/u,
  });
});

test('Start-Process errors are reported', async () => {
  const { spawn } = fakeSpawn(['error This command cannot be run due to the error: Access is denied.'], { exitCode: 2 });
  await assert.rejects(launchInstaller({ installerPath: 'C:/x.exe', spawn }), {
    code: 'INSTALLER_START_FAILED',
    message: /Access is denied/u,
  });
});

test('a missing PowerShell surfaces as ENOENT', async () => {
  const error = Object.assign(new Error('spawn powershell.exe ENOENT'), { code: 'ENOENT' });
  const { spawn } = fakeSpawn([], { error });
  await assert.rejects(launchInstaller({ installerPath: 'C:/x.exe', spawn }), { code: 'ENOENT' });
});

test('a stuck PowerShell is treated as a timeout and stopped', async () => {
  let child;
  const spawn = () => {
    child = new EventEmitter();
    child.stdout = new PassThrough();
    child.kill = () => { child.killed = true; };
    return child;
  };
  const result = await launchInstaller({ installerPath: 'C:/x.exe', spawn, timeoutMs: -9_990 });
  assert.deepEqual(result, { outcome: 'timeout', pid: undefined });
  assert.equal(child.killed, true);
});
