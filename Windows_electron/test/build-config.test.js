'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { build } = require('../package.json');

test('Windows build embeds the app icon while skipping code signing', () => {
  assert.equal(build.win.icon, 'src/resources/carta.png');
  assert.equal(build.win.signExecutable, false);
  assert.notEqual(build.win.signAndEditExecutable, false);
});
