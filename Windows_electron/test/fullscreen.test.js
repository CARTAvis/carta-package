'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');

const { installFullscreenEscape } = require('../src/modules/fullscreen');

test('Escape exits app fullscreen even when remote desktop hides the menu', () => {
  const webContents = new EventEmitter();
  let fullscreen = true;
  let prevented = false;
  const window = {
    webContents,
    isFullScreen: () => fullscreen,
    setFullScreen: (value) => { fullscreen = value; },
  };

  installFullscreenEscape(window);
  webContents.emit('before-input-event', { preventDefault: () => { prevented = true; } }, {
    type: 'keyDown',
    key: 'Escape',
  });

  assert.equal(fullscreen, false);
  assert.equal(prevented, true);
});
