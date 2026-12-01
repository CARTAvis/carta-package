'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PathGateway } = require('../src/modules/path-gateway');

function fakeWsl() {
  return {
    distro: 'Ubuntu',
    pathExists: async (candidate) => !candidate.includes('missing'),
    windowsToWslPath: async (candidate) => {
      const normalized = candidate.replaceAll('\\', '/');
      return `/mnt/${normalized[0].toLowerCase()}${normalized.slice(2)}`;
    },
  };
}

test('translates Windows drive paths, including other drives and Unicode', async () => {
  const gateway = new PathGateway({ wsl: fakeWsl() });
  assert.equal(await gateway.translate('D:\\觀測 data\\cube.fits'), '/mnt/d/觀測 data/cube.fits');
});

test('accepts POSIX and same-distro WSL UNC paths without realpath expansion', async () => {
  const gateway = new PathGateway({ wsl: fakeWsl() });
  assert.equal(await gateway.translate('/home/user/link/cube.fits'), '/home/user/link/cube.fits');
  assert.equal(
    await gateway.translate('\\\\wsl.localhost\\Ubuntu\\home\\user\\cube.fits'),
    '/home/user/cube.fits',
  );
});

test('rejects another distro and generic SMB UNC paths', async () => {
  const gateway = new PathGateway({ wsl: fakeWsl() });
  await assert.rejects(
    gateway.translate('\\\\wsl.localhost\\Debian\\home\\user\\cube.fits'),
    { code: 'WSL_DISTRO_PATH_MISMATCH' },
  );
  await assert.rejects(gateway.translate('\\\\server\\share\\cube.fits'), { code: 'UNC_PATH_UNSUPPORTED' });
});

test('translateMany keeps valid files and reports invalid files', async () => {
  const gateway = new PathGateway({ wsl: fakeWsl() });
  const result = await gateway.translateMany(['C:\\valid.fits', 'C:\\missing.fits']);
  assert.deepEqual(result.accepted.map((entry) => entry.wslPath), ['/mnt/c/valid.fits']);
  assert.equal(result.rejected[0].code, 'PATH_NOT_FOUND');
});

test('translateMany bounds concurrent WSL calls and preserves input order', async () => {
  let active = 0;
  let peak = 0;
  const wsl = {
    ...fakeWsl(),
    windowsToWslPath: async (candidate) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 2));
      active -= 1;
      return fakeWsl().windowsToWslPath(candidate);
    },
  };
  const gateway = new PathGateway({ wsl });
  const inputs = Array.from({ length: 40 }, (_, index) => String.raw`C:\data\${index}.fits`);
  const result = await gateway.translateMany(inputs, { concurrency: 4 });
  assert.ok(peak <= 4, `peak concurrency was ${peak}`);
  assert.deepEqual(result.accepted.map((entry) => entry.input), inputs);
});
