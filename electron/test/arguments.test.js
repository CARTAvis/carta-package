const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test } = require('node:test');

// The packages of the app are not installed for the tests, so it takes those of this folder.
process.env.NODE_PATH = path.join(__dirname, 'node_modules');
require('module').Module._initPaths();
const { parseArguments } = require('../app/arguments');

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'carta-arguments-'));
fs.writeFileSync(path.join(folder, 'a b.fits'), '');
test.after(() => fs.rmSync(folder, { recursive: true, force: true }));

test('takes images, their folder, and only the options that the backend knows', () => {
  const { files, folder: first, backendOptions, port } = parseArguments(['--no-sandbox', '--inspect=0', '--read_only_mode', 'a b.fits', '--verbosity=5', '--port=3010', '--no-browser'], folder);
  assert.deepEqual([files, first, port], [[path.join(folder, 'a b.fits')], folder, 3010]);
  assert.deepEqual(backendOptions.sort(), ['--read-only-mode', '--verbosity=5']);
});

test('starts in the home folder if a desktop starts the app', () => {
  assert.equal(parseArguments([], path.dirname(process.execPath)).folder, os.homedir());
  assert.equal(parseArguments([], folder).folder, folder);
  assert.deepEqual([[], [folder], ['a b.fits']].map((argv) => parseArguments(argv, folder).isFolderGiven), [false, true, false]);
});

test('says which file does not exist', () => {
  assert.throws(() => parseArguments(['missing.fits'], folder), { code: 'ENOENT' });
});
