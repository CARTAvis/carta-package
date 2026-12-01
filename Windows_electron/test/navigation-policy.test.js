'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { classifyNavigation } = require('../src/modules/navigation-policy');

const frontend = path.resolve(String.raw`C:\Program Files\CARTA\resources\carta\share\carta\frontend`);

test('keeps bundled frontend pages such as popouts inside Electron', () => {
  const popout = pathToFileURL(path.join(frontend, 'popout.html')).href;
  assert.equal(classifyNavigation(`${popout}?id=1`, [frontend]), 'allow');
});

test('sends web links to the system browser', () => {
  assert.equal(classifyNavigation('https://carta.readthedocs.io/', [frontend]), 'external');
  assert.equal(classifyNavigation('http://get.webgl.org', [frontend]), 'external');
});

test('refuses other local files and unknown schemes', () => {
  const outside = pathToFileURL(path.resolve(String.raw`C:\Windows\System32\notepad.exe`)).href;
  assert.equal(classifyNavigation(outside, [frontend]), 'deny');
  assert.equal(classifyNavigation('javascript:alert(1)', [frontend]), 'deny');
  assert.equal(classifyNavigation('not a url', [frontend]), 'deny');
});
