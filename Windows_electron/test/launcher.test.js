'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const launcherPath = path.join(__dirname, '..', 'src', 'resources', 'carta-launcher.sh');
const launcher = fs.readFileSync(launcherPath, 'utf8');

test('launcher uses a relative CASAPATH rooted like the packaged macOS launcher', () => {
  assert.match(launcher, /export CASAPATH="\.\.\/\.\.\/\.\.\/\.\.\/\.\.\/\$bundle_path\/etc linux"/u);
  assert.doesNotMatch(launcher, /export CASAPATH="\$bundle_path\/etc linux"/u);
});
