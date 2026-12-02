'use strict';

const { AppError } = require('./app-error');

const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u;

// The CARTA backend version shipped in this build's payload. It is recorded in
// package.json as "cartaBackendVersion", separately from the desktop version,
// and `npm run dist` refuses to package a payload that reports anything else.
function bundledBackendVersion(packageJson) {
  const version = packageJson?.cartaBackendVersion;
  if (typeof version !== 'string' || !VERSION_PATTERN.test(version)) {
    throw new Error('package.json must set "cartaBackendVersion" to the version reported by carta_backend --version.');
  }
  return version;
}

// Guards against a damaged or hand-modified installation; a correctly built
// installer always passes.
function assertBackendVersion(found, expected) {
  if (found === expected) return;
  throw new AppError(
    'BACKEND_VERSION_MISMATCH',
    `This CARTA installation expects backend ${expected}, but found ${found || 'no version'}. Reinstall CARTA.`,
    { details: { expected, found } },
  );
}

module.exports = { assertBackendVersion, bundledBackendVersion };
