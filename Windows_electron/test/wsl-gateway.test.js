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

function buffers(stdout, stderr = '') {
  return { stdout: Buffer.from(stdout), stderr: Buffer.from(stderr) };
}
