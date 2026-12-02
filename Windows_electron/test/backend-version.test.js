'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const packageJson = require('../package.json');
const { assertBackendVersion, bundledBackendVersion } = require('../src/modules/backend-version');
const { backendVersionProblem } = require('../scripts/verify-payload');

test('package.json records the bundled backend version separately from the desktop version', () => {
  assert.match(bundledBackendVersion(packageJson), /^\d+\.\d+\.\d+/u);
});

test('the recorded backend version does not follow the desktop version', () => {
  assert.equal(bundledBackendVersion({ version: '6.0.1', cartaBackendVersion: '6.0.0' }), '6.0.0');
  assert.equal(bundledBackendVersion({ cartaBackendVersion: '6.1.0-beta.1' }), '6.1.0-beta.1');
});

test('a missing or malformed backend version is rejected', () => {
  for (const cartaBackendVersion of [undefined, '', '6.0', 'v6.0.0', ' 6.0.0', 6]) {
    assert.throws(() => bundledBackendVersion({ version: '6.0.0', cartaBackendVersion }), /cartaBackendVersion/u);
  }
});

test('a backend reporting the recorded version passes the runtime check', () => {
  assert.doesNotThrow(() => assertBackendVersion('6.0.0', '6.0.0'));
});

test('a backend reporting another version fails the runtime check', () => {
  assert.throws(() => assertBackendVersion('5.1.0', '6.0.0'), (error) => {
    assert.equal(error.code, 'BACKEND_VERSION_MISMATCH');
    assert.match(error.message, /expects backend 6\.0\.0, but found 5\.1\.0\. Reinstall CARTA\./u);
    return true;
  });
});

test('the build accepts a payload whose backend reports the recorded version', () => {
  const distros = [];
  const run = (distro) => {
    distros.push(distro);
    return { status: 0, stdout: '6.0.0', stderr: '' };
  };
  assert.equal(backendVersionProblem({ packageJson: { cartaBackendVersion: '6.0.0' }, distro: 'Ubuntu', run }), undefined);
  assert.deepEqual(distros, ['Ubuntu']);
});

test('the build rejects a payload whose backend reports another version', () => {
  const problem = backendVersionProblem({
    packageJson: { version: '6.0.0', cartaBackendVersion: '6.0.0' },
    distro: 'Ubuntu',
    run: () => ({ status: 0, stdout: '6.1.0', stderr: '' }),
  });
  assert.match(problem, /reports 6\.1\.0, but package\.json "cartaBackendVersion" is 6\.0\.0/u);
});

test('the build fails when the backend cannot be run', () => {
  const problem = backendVersionProblem({
    packageJson: { cartaBackendVersion: '6.0.0' },
    distro: 'Ubuntu-24.04',
    run: () => ({ status: 1, stdout: '', stderr: 'There is no distribution with the supplied name.' }),
  });
  assert.match(problem, /WSL distro Ubuntu-24\.04: There is no distribution/u);
});

test('the build fails without a recorded backend version and does not run WSL', () => {
  let ran = false;
  const problem = backendVersionProblem({
    packageJson: { version: '6.0.0' },
    distro: 'Ubuntu',
    run: () => { ran = true; },
  });
  assert.match(problem, /cartaBackendVersion/u);
  assert.equal(ran, false);
});
