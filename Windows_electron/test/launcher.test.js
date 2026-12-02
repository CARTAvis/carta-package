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

test('launcher enables the scripting interface before user backend arguments', () => {
  // Later options win, so a user can still pass -- --enable_scripting=false.
  const scripting = launcher.indexOf('--enable_scripting');
  assert.ok(scripting > 0, 'launcher should pass --enable_scripting');
  assert.ok(scripting < launcher.indexOf('"$@" &'));
});

test('launcher keeps LF line endings and Git is told to keep them', () => {
  assert.doesNotMatch(launcher, /\r/u, 'CRLF breaks /bin/sh in WSL');
  const attributes = fs.readFileSync(path.join(__dirname, '..', '.gitattributes'), 'utf8');
  assert.match(attributes, /^\*\.sh\s+text\s+eol=lf$/mu);
});
