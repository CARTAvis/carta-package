'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { parseThrottleKbps } = require('../scripts/serve-updates');

test('update fixture server accepts an optional non-negative bandwidth limit', () => {
  assert.equal(parseThrottleKbps(undefined), 0);
  assert.equal(parseThrottleKbps(''), 0);
  assert.equal(parseThrottleKbps('512'), 512);
  assert.equal(parseThrottleKbps('0'), 0);
  assert.throws(() => parseThrottleKbps('-1'), /non-negative/u);
  assert.throws(() => parseThrottleKbps('fast'), /non-negative/u);
});

test('update fixture server validates its port', () => {
  const { parsePort } = require('../scripts/serve-updates');
  assert.equal(parsePort(undefined), 8080);
  assert.equal(parsePort('9000'), 9000);
  assert.throws(() => parsePort('0'), /port/u);
  assert.throws(() => parsePort('http'), /port/u);
});

test('update fixture server rejects malformed URLs without crashing', async () => {
  const http = require('node:http');
  const os = require('node:os');
  const { createUpdateServer } = require('../scripts/serve-updates');
  const server = createUpdateServer({ root: os.tmpdir(), throttleBytesPerSecond: 0 });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const get = (urlPath) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', path: urlPath, port }, (response) => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject);
  });
  try {
    assert.equal(await get('/%E0%A4%A'), 400);
    assert.equal(await get('/does-not-exist.yml'), 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
