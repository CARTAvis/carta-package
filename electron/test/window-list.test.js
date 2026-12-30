// Run: npm run unit
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, beforeEach, afterEach } = require('node:test');

const { WindowList, shouldRestoreWindows } = require('../app/window-list');

const SCREENS = [{ x: 0, y: 25, width: 1600, height: 875 }, { x: 1600, y: 0, width: 1920, height: 1080 }];
const PLACE = { x: 100, y: 50, width: 800, height: 600, isMaximized: false, isFullScreen: false };
let folder;
let file;

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'carta-windows-'));
  file = path.join(folder, 'data', 'windows.json');
});
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

test('gives back the windows as they were', () => {
  const places = [{ ...PLACE, sessionId: '' }, { ...PLACE, x: 1700, isFullScreen: true, sessionId: 'a1' }, PLACE];
  new WindowList(file).save(places);
  assert.deepEqual(new WindowList(file).load(SCREENS), places);
});

test('a window on a screen that is gone keeps only its size', () => {
  new WindowList(file).save([{ ...PLACE, x: 1700 }, { ...PLACE, y: 895 }, { ...PLACE, x: 1550 }]);
  const [first, second, third] = new WindowList(file).load([SCREENS[0]]);
  assert.deepEqual([first.x, first.width, second.x, third.x], [undefined, 800, undefined, undefined]);
});

test('ignores a file that is missing, broken, or has other things', () => {
  const list = new WindowList(file);
  assert.deepEqual(list.load(SCREENS), []);
  fs.mkdirSync(path.dirname(file));
  for (const text of ['', '{', '{}', 'null', '[null, 3, {"x": 1}, {"x": 1, "y": 1, "width": 0, "height": 5}]']) {
    fs.writeFileSync(file, text);
    assert.deepEqual(list.load(SCREENS), []);
  }
  fs.writeFileSync(file, JSON.stringify(Array(500).fill(PLACE)));
  assert.equal(list.load(SCREENS).length, 20);
});

test('the preference decides whether the windows come back', () => {
  const preferences = path.join(folder, 'preferences.json');
  assert.equal(shouldRestoreWindows(preferences), true);
  for (const [text, expected] of [['{}', true], ['{"lastSession": "always"}', true], ['{"lastSession": "ask"}', false], ['{"lastSession": "never"}', false], ['{', true]]) {
    fs.writeFileSync(preferences, text);
    assert.equal(shouldRestoreWindows(preferences), expected);
  }
});

test('the windows come back once after an update', () => {
  const list = new WindowList(file);
  assert.equal(list.takeRestoreMark(), false);
  list.save([PLACE]);
  list.restoreAtNextStart();
  assert.equal(new WindowList(file).takeRestoreMark(), true);
  assert.equal(new WindowList(file).takeRestoreMark(), false);
});
