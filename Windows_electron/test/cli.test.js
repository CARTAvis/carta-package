'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseDesktopArguments } = require('../src/modules/cli');

test('parses packaged file requests and desktop options', () => {
  const result = parseDesktopArguments([
    'C:\\Program Files\\CARTA\\CARTA.exe',
    '--wsl-distro=Ubuntu-24.04',
    '--inspect',
    'D:\\science data\\cube.fits',
  ], { isPackaged: true });
  assert.equal(result.wslDistro, 'Ubuntu-24.04');
  assert.equal(result.inspect, true);
  assert.deepEqual(result.files, ['D:\\science data\\cube.fits']);
});

test('separates backend options after the delimiter', () => {
  const result = parseDesktopArguments([
    'electron.exe', '.', 'cube.fits', '--', '--verbosity=5', '--read_only_mode',
  ]);
  assert.deepEqual(result.backendArgs, ['--verbosity=5', '--read_only_mode']);
  assert.deepEqual(result.files, ['cube.fits']);
});

test('rejects unknown desktop options before the delimiter', () => {
  assert.throws(
    () => parseDesktopArguments(['CARTA.exe', '--verbosity=5'], { isPackaged: true }),
    { code: 'UNKNOWN_DESKTOP_ARGUMENT' },
  );
});

test('preserves absolute POSIX paths for the Path Gateway', () => {
  const result = parseDesktopArguments(['CARTA.exe', '/mnt/d/cube.fits'], { isPackaged: true });
  assert.deepEqual(result.files, ['/mnt/d/cube.fits']);
});

test('resolves relative files against the requesting process directory', () => {
  const { resolveRequestFiles } = require('../src/modules/cli');
  const unc = String.raw`\\wsl.localhost\Ubuntu\y.fits`;
  assert.deepEqual(
    resolveRequestFiles(
      ['cube.fits', String.raw`..\other\a.fits`, String.raw`D:\abs.fits`, '/mnt/c/x.fits', unc],
      String.raw`E:\data\run1`,
    ),
    [
      String.raw`E:\data\run1\cube.fits`,
      String.raw`E:\data\other\a.fits`,
      String.raw`D:\abs.fits`,
      '/mnt/c/x.fits',
      unc,
    ],
  );
});

test('ignores the --updated flag the NSIS installer adds when it relaunches CARTA', () => {
  const result = parseDesktopArguments(['C:\CARTA\CARTA.exe', '--updated'], { isPackaged: true });
  assert.deepEqual(result, { backendArgs: [], files: [], inspect: false, wslDistro: undefined });
  const withFile = parseDesktopArguments(['C:\CARTA\CARTA.exe', '--updated', 'D:\cube.fits'], { isPackaged: true });
  assert.deepEqual(withFile.files, ['D:\cube.fits']);
});
