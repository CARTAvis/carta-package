'use strict';

const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const test = require('node:test');
const assert = require('node:assert/strict');
const { BackendSession, validateBackendArgs } = require('../src/modules/backend-session');

test('rejects backend options that could override desktop security and lifecycle', () => {
  assert.throws(() => validateBackendArgs(['--host=0.0.0.0']), { code: 'BACKEND_OPTION_MANAGED' });
  assert.throws(() => validateBackendArgs(['--debug_no_auth']), { code: 'BACKEND_OPTION_MANAGED' });
  assert.throws(() => validateBackendArgs(['/mnt/d/other']), { code: 'BACKEND_POSITIONAL_ARGUMENT_UNSUPPORTED' });
  assert.doesNotThrow(() => validateBackendArgs(['--verbosity=5', '--read_only_mode']));
});

test('starts via argv-safe WSL execution, keeps token off argv, and stops the exact process group', async () => {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.exitCode = null;
  child.signalCode = null;
  child.kill = () => {};
  let stdin = '';
  child.stdin.on('data', (chunk) => { stdin += chunk.toString('utf8'); });

  let spawnArgs;
  const spawnProcess = (_command, args) => {
    spawnArgs = args;
    process.nextTick(() => {
      child.stdout.write('CARTA_BACKEND_PID=4242\n');
      child.stdout.write('CARTA is available at http://127.0.0.1:50001/\n');
    });
    return child;
  };
  const killCalls = [];
  const logEvents = [];
  const wsl = {
    exec: async (...args) => {
      killCalls.push(args);
      child.exitCode = 0;
      child.emit('exit', 0, null);
    },
  };
  const session = new BackendSession({
    bundlePath: '/mnt/c/app/carta',
    distro: 'Ubuntu',
    launcherPath: '/mnt/c/app/launcher.sh',
    logger: { info: (event) => logEvents.push(event) },
    spawnProcess,
    waitUntilReady: async () => {},
    wsl,
  });

  const connection = await session.start({ baseDirectory: '/mnt/d/science data' });
  assert.equal(connection.port, 50001);
  assert.equal(spawnArgs.includes(connection.authToken), false);
  assert.equal(stdin, `${connection.authToken}\n`);
  await session.stop();
  assert.deepEqual(killCalls[0][1], ['-TERM', '--', '-4242']);
  assert.equal(logEvents.at(-1), 'backend.stopped');
});

test('keeps the first launcher-owned process group when later output repeats the PID marker', async () => {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.exitCode = null;
  child.signalCode = null;
  child.kill = () => {};

  const killCalls = [];
  const wsl = {
    exec: async (...args) => {
      killCalls.push(args);
      child.exitCode = 0;
      child.emit('exit', 0, null);
    },
  };
  const session = new BackendSession({
    bundlePath: '/mnt/c/app/carta',
    distro: 'Ubuntu',
    launcherPath: '/mnt/c/app/launcher.sh',
    spawnProcess: (_command, _args) => {
      process.nextTick(() => {
        child.stdout.write('CARTA_BACKEND_PID=4242\n');
        child.stdout.write('CARTA is available at http://127.0.0.1:50002/\n');
      });
      return child;
    },
    waitUntilReady: async () => {},
    wsl,
  });

  await session.start({ baseDirectory: '/mnt/d/science data' });
  child.stdout.write(`${'x'.repeat(8_192)}\nCARTA_BACKEND_PID=9898\n`);
  await session.stop();

  assert.deepEqual(killCalls[0][1], ['-TERM', '--', '-4242']);
});

test('keeps the first announced port and exposes redacted output for diagnostics', async () => {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.exitCode = null;
  child.signalCode = null;
  child.kill = () => {};
  let session;
  const spawnProcess = () => {
    process.nextTick(() => {
      child.stdout.write(`token ${session.authToken}\n`);
      child.stdout.write('CARTA_BACKEND_PID=77\nhttp://127.0.0.1:50001/\nsee http://example.org:9999/\n');
    });
    return child;
  };
  let probed;
  session = new BackendSession({
    bundlePath: '/b',
    distro: 'Ubuntu',
    launcherPath: '/l',
    spawnProcess,
    waitUntilReady: async (url) => { probed = url; },
    wsl: { exec: async () => {} },
  });
  const connection = await session.start({ baseDirectory: '/home' });
  child.stdout.write('later http://127.0.0.1:60000/\n');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(connection.port, 50001);
  assert.equal(session.port, 50001);
  assert.equal(probed, 'http://127.0.0.1:50001/');
  assert.equal(session.recentOutput().includes(session.authToken), false);
  assert.match(session.recentOutput(), /\[REDACTED\]/u);
});
