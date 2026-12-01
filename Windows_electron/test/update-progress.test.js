'use strict';

const { EventEmitter } = require('node:events');
const assert = require('node:assert/strict');
const test = require('node:test');
const { createUpdateProgress } = require('../src/modules/update-progress');

function createBrowserWindowFixture({ deferScripts = false } = {}) {
  let currentWindow;
  const parentWindow = {
    progress: [],
    isDestroyed() {
      return false;
    },
    setProgressBar(value, options) {
      this.progress.push({ options, value });
    },
  };

  class FakeBrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      this.destroyed = false;
      this.executedScripts = [];
      this.pendingScripts = [];
      this.options = options;
      this.webContents = new EventEmitter();
      this.webContents.executeJavaScript = (script) => {
        this.executedScripts.push(script);
        if (!deferScripts) return Promise.resolve();
        return new Promise((resolve) => {
          this.pendingScripts.push({ resolve, script });
        });
      };
      currentWindow = this;
    }

    resolveNextScript() {
      this.pendingScripts.shift()?.resolve();
    }

    destroy() {
      this.destroyed = true;
      this.emit('closed');
    }

    isDestroyed() {
      return this.destroyed;
    }

    loadURL(url) {
      this.loadedUrl = url;
      return Promise.resolve();
    }

    setMenu(menu) {
      this.menu = menu;
    }
  }

  return {
    BrowserWindow: FakeBrowserWindow,
    getWindow() {
      return currentWindow;
    },
    getParentWindow() {
      return parentWindow;
    },
  };
}

test('update progress uses a compact content-sized window and marks completed downloads', async () => {
  const browser = createBrowserWindowFixture();
  const progress = createUpdateProgress({
    BrowserWindow: browser.BrowserWindow,
    getParentWindow: browser.getParentWindow,
  });

  progress.open({ version: '6.0.1' });
  const window = browser.getWindow();
  const html = decodeURIComponent(window.loadedUrl.split(',')[1]);

  assert.equal(window.options.useContentSize, true);
  assert.match(html, /overflow: hidden/u);
  assert.match(html, /Update to CARTA/u);
  assert.deepEqual(browser.getParentWindow().progress.at(-1), {
    options: { mode: 'normal' },
    value: 0,
  });

  progress.update({
    bytesPerSecond: 565_000,
    percent: 0.258,
    total: 223_200_000,
    transferred: 576_000,
  });
  assert.match(window.executedScripts.at(-1), /0\.3%/u);

  progress.update({
    bytesPerSecond: 500_000,
    percent: 100,
    total: 223_200_000,
    transferred: 223_200_000,
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.match(window.executedScripts.at(-1), /Preparing update/u);
  assert.match(window.executedScripts.at(-1), /Download complete/u);
  assert.match(window.executedScripts.at(-1), /hidden = true/u);
  assert.deepEqual(browser.getParentWindow().progress.at(-1), {
    options: { mode: 'normal' },
    value: 1,
  });

  progress.showError('network failed');
  // The red error bar keeps the last progress so Windows actually draws it.
  assert.deepEqual(browser.getParentWindow().progress.at(-1), {
    options: { mode: 'error' },
    value: 1,
  });

  progress.close();
  assert.deepEqual(browser.getParentWindow().progress.at(-1), {
    options: { mode: 'normal' },
    value: -1,
  });
});

test('update progress coalesces renderer updates and preserves the final state', async () => {
  const browser = createBrowserWindowFixture({ deferScripts: true });
  const progress = createUpdateProgress({
    BrowserWindow: browser.BrowserWindow,
    getParentWindow: browser.getParentWindow,
  });

  progress.open({ version: '6.0.1' });
  const window = browser.getWindow();

  progress.update({ percent: 1, total: 100, transferred: 1 });
  progress.update({ percent: 50, total: 100, transferred: 50 });
  progress.update({ percent: 100, total: 100, transferred: 100 });

  assert.equal(window.executedScripts.length, 1);
  window.resolveNextScript();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(window.executedScripts.length, 2);
  assert.match(window.executedScripts.at(-1), /Download complete/u);
  assert.match(window.executedScripts.at(-1), /Preparing update/u);

  progress.close();
});

test('taskbar progress stays on the window chosen at open, even after focus moves', () => {
  const browser = createBrowserWindowFixture();
  const original = browser.getParentWindow();
  let current = original;
  const progress = createUpdateProgress({
    BrowserWindow: browser.BrowserWindow,
    getParentWindow: () => current,
  });

  progress.open({ version: '6.0.1' });
  // Once the progress window has focus, the app's parent lookup returns it.
  current = browser.getWindow();
  progress.update({ percent: 40, total: 100, transferred: 40 });
  progress.close();

  assert.deepEqual(original.progress.map((entry) => entry.value), [0, 0.4, -1]);
});

test('download errors paint the taskbar red at the last progress and report a closed window', () => {
  const browser = createBrowserWindowFixture();
  const progress = createUpdateProgress({
    BrowserWindow: browser.BrowserWindow,
    getParentWindow: browser.getParentWindow,
  });

  progress.open({ version: '6.0.1' });
  progress.update({ percent: 30, total: 100, transferred: 30 });
  assert.equal(progress.showError('network failed'), true);
  assert.deepEqual(browser.getParentWindow().progress.at(-1), {
    options: { mode: 'error' },
    value: 0.3,
  });

  progress.close();
  assert.equal(progress.showError('verification failed'), false);
});

test('sizes use KB/MB/GB and time left is readable', () => {
  const { formatBytes, formatTimeLeft } = require('../src/modules/update-progress');
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB');
  assert.equal(formatBytes(3 * 1024 * 1024 * 1024), '3.00 GB');
  assert.equal(formatTimeLeft(0), '');
  assert.equal(formatTimeLeft(42.2), '43 sec left');
  assert.equal(formatTimeLeft(1234), '21 min left');
  assert.equal(formatTimeLeft(3600), '1 hr left');
  assert.equal(formatTimeLeft(5000), '1 hr 24 min left');
});
