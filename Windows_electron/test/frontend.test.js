'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { appendFiles, buildAppendScript } = require('../src/modules/frontend-adapter');
const { buildFrontendUrl } = require('../src/modules/frontend-url');

test('frontend URL safely transports WSL paths and connection data', () => {
  const href = buildFrontendUrl({
    authToken: 'secret',
    files: ['/mnt/d/觀測 data/cube.fits'],
    indexPath: 'C:\\Program Files\\CARTA\\index.html',
    port: 50000,
  });
  const parsed = new URL(href);
  assert.equal(parsed.searchParams.get('socketUrl'), 'ws://127.0.0.1:50000');
  assert.equal(parsed.searchParams.get('token'), 'secret');
  assert.equal(parsed.searchParams.get('files'), '/mnt/d/觀測 data/cube.fits');
});

test('frontend adapter does not interpolate a raw user path into JavaScript', () => {
  const path = "/mnt/d/a');globalThis.pwned=true;//.fits";
  const script = buildAppendScript([path]);
  assert.equal(script.includes(path), false);
  assert.match(script, /globalThis\.app\.appendFile/u);
});

test('frontend adapter waits until CARTA exposes appendFile', async () => {
  let attempts = 0;
  const webContents = {
    executeJavaScript: async () => ({ ready: ++attempts > 1, failures: [] }),
  };
  const result = await appendFiles(webContents, ['/mnt/c/cube.fits'], { intervalMs: 1, timeoutMs: 100 });
  assert.equal(result.ready, true);
  assert.equal(attempts, 2);
});
