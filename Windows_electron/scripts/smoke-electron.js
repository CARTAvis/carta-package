'use strict';

const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');

const execFilePromise = promisify(execFile);

async function main() {
  const projectRoot = path.join(__dirname, '..');
  const executable = process.env.CARTA_SMOKE_EXECUTABLE || require('electron');
  const packaged = Boolean(process.env.CARTA_SMOKE_EXECUTABLE);
  const command = packaged ? 'powershell.exe' : executable;
  const args = packaged
    ? ['-NoProfile', '-NonInteractive', '-Command', '& $env:CARTA_SMOKE_EXECUTABLE']
    : ['.'];
  const child = spawn(command, args, {
    cwd: projectRoot,
    env: {
      ...process.env,
      CARTA_SMOKE_AUTO_QUIT_MS: process.env.CARTA_SMOKE_AUTO_QUIT_MS || '500',
      CARTA_SMOKE_MODE: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk.toString('utf8'); });
  child.stderr.on('data', (chunk) => { output += chunk.toString('utf8'); });
  const exitCode = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => resolve(code));
  });
  if (exitCode !== 0) throw new Error(`Electron smoke test exited with ${exitCode}.\n${output}`);

  const distro = process.env.CARTA_WSL_DISTRO || 'Ubuntu';
  try {
    const result = await execFilePromise('wsl.exe', [
      '--distribution', distro, '--exec', 'pgrep', '-a', 'carta_backend',
    ], { windowsHide: true });
    if (result.stdout.trim()) throw new Error(`Orphan backend found:\n${result.stdout}`);
  } catch (error) {
    if (error.code !== 1) throw error;
  }
  console.log('Electron reached CARTA and exited without leaving a backend process.');
}

main().catch((error) => {
  console.error(error.stack || error.message);
  if (error.code) console.error(`code=${error.code} errno=${error.errno} syscall=${error.syscall}`);
  process.exitCode = 1;
});
