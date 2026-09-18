'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { build } = require('../package.json');

test('Windows build embeds the app icon while skipping code signing', () => {
  assert.equal(build.win.icon, 'src/resources/carta.png');
  assert.equal(build.win.signExecutable, false);
  assert.notEqual(build.win.signAndEditExecutable, false);
});

test('NSIS installer is always English', () => {
  assert.deepEqual(build.nsis.installerLanguages, ['en_US']);
  assert.equal(build.nsis.multiLanguageInstaller, false);
  assert.equal(build.nsis.language, '1033');
  assert.equal(build.nsis.displayLanguageSelector, false);
});
