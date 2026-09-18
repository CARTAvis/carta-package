'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { requestQuit } = require('../src/modules/quit-confirmation');

test('quitting with multiple windows requires explicit confirmation', async () => {
  let quitCalls = 0;
  let receivedParent;
  let receivedOptions;
  const parentWindow = { id: 42 };

  await requestQuit({
    app: { quit: () => { quitCalls += 1; } },
    dialog: {
      showMessageBox: async (parent, options) => {
        receivedParent = parent;
        receivedOptions = options;
        return { response: 1 };
      },
    },
    parentWindow,
    windowCount: 2,
  });

  assert.equal(quitCalls, 0);
  assert.equal(receivedParent, parentWindow);
  assert.deepEqual(receivedOptions.buttons, ['Quit CARTA', 'Cancel']);
  assert.equal(receivedOptions.defaultId, 1);
  assert.equal(receivedOptions.message, 'Are you sure you want to quit CARTA?');
  assert.equal(receivedOptions.detail, 'This will close all CARTA windows.');
});

test('quitting with one window does not require confirmation', async () => {
  let quitCalls = 0;

  await requestQuit({
    app: { quit: () => { quitCalls += 1; } },
    dialog: { showMessageBox: async () => { throw new Error('unexpected dialog'); } },
    parentWindow: { id: 42 },
    windowCount: 1,
  });

  assert.equal(quitCalls, 1);
});
