'use strict';

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const launcherPath = path.join(__dirname, '..', 'src', 'resources', 'carta-launcher.sh');
const launcher = fs.readFileSync(launcherPath, 'utf8');

test('launcher uses a relative CASAPATH rooted like the packaged macOS launcher', () => {
  assert.match(launcher, /export CASAPATH="\.\.\/\.\.\/\.\.\/\.\.\/\.\.\/\$casa_root linux"/u);
  assert.match(launcher, /^casa_root="\$bundle_path\/etc"$/mu);
});

// Runs the launcher's CASAPATH block in WSL with a throwaway HOME and prints
// the resulting CASAPATH plus where its root resolves to.
function casapathFor(bundlePath) {
  const block = launcher.match(/# BEGIN casapath\n([\s\S]*?)# END casapath/u)[1];
  const script = [
    'set -eu',
    'HOME=$(mktemp -d)',
    'unset XDG_CACHE_HOME',
    'bundle_path=$1',
    'mkdir -p "$bundle_path/etc/data"',
    block,
    // casacore collapses the leading ../ at /, as the packaged backend showed.
    'root=$(printf "%s" "${CASAPATH% linux}" | sed "s#^\\(\\.\\./\\)*##")',
    'printf "%s\\n%s\\n" "$CASAPATH" "$(cd "$root/data" && pwd -P)"',
    'rm -rf "$HOME" "$bundle_path"',
  ].join('\n');
  return childProcess.execFileSync('wsl.exe', ['--exec', 'sh', '-c', script, 'sh', bundlePath], {
    encoding: 'utf8',
    timeout: 60_000,
    windowsHide: true,
  }).trim().split('\n');
}

const wslAvailable = process.platform === 'win32'
  && childProcess.spawnSync('wsl.exe', ['--exec', 'true'], { timeout: 60_000, windowsHide: true }).status === 0;

test('CASAPATH root has no space even when the bundle path does', { skip: !wslAvailable && 'needs WSL' }, () => {
  const bundle = '/tmp/carta casapath test/resources/carta';
  const [casapath, resolved] = casapathFor(bundle);
  assert.equal(casapath.split(/\s+/u).length, 2, `CASAPATH must be "<root> linux": ${casapath}`);
  assert.equal(resolved, `${bundle}/etc/data`);
});

test('CASAPATH is unchanged for a bundle path without spaces', { skip: !wslAvailable && 'needs WSL' }, () => {
  const bundle = '/tmp/carta-casapath-test/resources/carta';
  const [casapath] = casapathFor(bundle);
  assert.equal(casapath, `../../../../../${bundle}/etc linux`);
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
