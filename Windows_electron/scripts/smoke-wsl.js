'use strict';

const os = require('node:os');
const path = require('node:path');
const { BackendSession } = require('../src/modules/backend-session');
const { PathGateway } = require('../src/modules/path-gateway');
const { WslGateway } = require('../src/modules/wsl-gateway');

async function main() {
  const distro = process.env.CARTA_WSL_DISTRO || 'Ubuntu';
  const root = path.join(__dirname, '..');
  const wsl = new WslGateway({ distro });
  const environment = await wsl.preflight();
  const paths = new PathGateway({ wsl });
  const bundlePath = await paths.translate(path.join(root, 'carta'));
  const launcherPath = await paths.translate(path.join(root, 'src', 'resources', 'carta-launcher.sh'));
  const baseDirectory = await paths.translate(os.homedir());
  const session = new BackendSession({ bundlePath, distro, launcherPath, wsl });
  try {
    const connection = await session.start({ baseDirectory });
    console.log(`CARTA ${environment.architecture} backend became ready on localhost:${connection.port}.`);
  } finally {
    await session.stop();
  }
}

main().catch((error) => {
  console.error(`${error.code || error.name}: ${error.message}`);
  if (error.details?.output) console.error(error.details.output);
  process.exitCode = 1;
});
