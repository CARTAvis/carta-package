'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { bundledBackendVersion } = require('../src/modules/backend-version');
const { decodeWslOutput } = require('../src/modules/wsl-gateway');

const projectRoot = path.join(__dirname, '..');
const required = [
  'carta/bin/carta_backend',
  'carta/lib',
  'carta/etc/data',
  'carta/share/carta/frontend/index.html',
  'src/resources/carta-launcher.sh',
];

function missingPayloadFiles(root = projectRoot) {
  return required.filter((relativePath) => !fs.existsSync(path.join(root, relativePath)));
}

function runPayloadBackend(distro, root = projectRoot) {
  const result = spawnSync('wsl.exe', [
    '--distribution', distro,
    '--cd', root,
    '--exec', 'env', 'LD_LIBRARY_PATH=carta/lib', 'carta/bin/carta_backend', '--version',
  ], { timeout: 60_000, windowsHide: true });
  return {
    error: result.error,
    status: result.status,
    stderr: decodeWslOutput(result.stderr).trim(),
    stdout: decodeWslOutput(result.stdout).trim(),
  };
}

// Returns an error message, or undefined when the payload's backend reports
// the version recorded in package.json.
function backendVersionProblem({ packageJson, distro, run = runPayloadBackend }) {
  let expected;
  try {
    expected = bundledBackendVersion(packageJson);
  } catch (error) {
    return error.message;
  }
  const result = run(distro);
  if (result.error || result.status !== 0) {
    const reason = result.error?.message || result.stderr || result.stdout || `exit code ${result.status}`;
    return `Could not run the payload's carta_backend --version in WSL distro ${distro}: ${reason}`;
  }
  if (result.stdout !== expected) {
    return `The payload's backend reports ${result.stdout || 'no version'}, but package.json "cartaBackendVersion" is ${expected}.`
      + ' Use the matching payload, or update "cartaBackendVersion".';
  }
  return undefined;
}

function main() {
  const missing = missingPayloadFiles();
  if (missing.length > 0) {
    console.error(`CARTA payload is incomplete:\n${missing.map((item) => `- ${item}`).join('\n')}`);
    process.exit(1);
  }
  const packageJson = require('../package.json');
  const distro = process.env.CARTA_WSL_DISTRO || 'Ubuntu';
  const problem = backendVersionProblem({ packageJson, distro });
  if (problem) {
    console.error(problem);
    process.exit(1);
  }
  console.log(`CARTA payload is complete; backend ${packageJson.cartaBackendVersion}.`);
}

if (require.main === module) main();

module.exports = { backendVersionProblem, missingPayloadFiles };
