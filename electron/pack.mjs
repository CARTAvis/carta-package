/**
 * Packages carta-engine (the Rust image server) with a build of carta-frontend as a desktop app.
 *
 * Usage: node pack.mjs <frontend build folder> <carta_backend> <version> [--license <LICENSE of carta-engine>] [--test]
 *
 * The app is for the system of `carta_backend`: a .dmg for macOS, an AppImage for Linux, an installer for Windows. It has its own name
 * and settings (~/.carta-engine), so it can be used next to CARTA. The result is in build/dist. With --test, it makes only the unsigned
 * folder of the app. On macOS, it signs with the "Developer ID Application" certificate of the login keychain, and notarizes if
 * APPLE_KEYCHAIN_PROFILE names a profile that was stored with "xcrun notarytool store-credentials".
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

const HERE = import.meta.dirname;
const BUILD = path.join(HERE, 'build');

/** Returns the system and the processor of a program, from its first bytes. */
function readTarget(file) {
  const data = Buffer.alloc(4096);
  const handle = fs.openSync(file);
  fs.readSync(handle, data, 0, data.length, 0);
  fs.closeSync(handle);
  if (data.readUInt32BE(0) === 0x7f454c46) {
    return { system: 'linux', arch: { 0x3e: 'x64', 0xb7: 'arm64' }[data.readUInt16LE(18)] };
  }
  if (data.readUInt32LE(0) === 0xfeedfacf) {
    return { system: 'mac', arch: { 0x01000007: 'x64', 0x0100000c: 'arm64' }[data.readUInt32LE(4)] };
  }
  const header = data.toString('latin1', 0, 2) === 'MZ' ? data.readUInt32LE(0x3c) : -1;
  if (header >= 0 && header < 4000 && data.toString('latin1', header, header + 2) === 'PE') {
    return { system: 'win', arch: { 0x8664: 'x64', 0xaa64: 'arm64' }[data.readUInt16LE(header + 4)] };
  }
  throw new Error(`${file} is not a program for macOS, Linux or Windows`);
}

const { values, positionals } = parseArgs({ allowPositionals: true, options: { license: { type: 'string' }, test: { type: 'boolean' } } });
const [frontend, backend, version] = positionals;
if (!version) {
  throw new Error('Usage: node pack.mjs <frontend build folder> <carta_backend> <version> [--license <file>] [--test]');
}
if (!fs.existsSync(path.join(frontend, 'index.html'))) {
  throw new Error(`No frontend build in ${frontend}`);
}
const { system, arch } = readTarget(backend);
if (!arch) {
  throw new Error(`${backend} is for a processor that this script does not know`);
}

fs.rmSync(BUILD, { recursive: true, force: true });
fs.cpSync(path.join(HERE, 'app'), BUILD, { recursive: true, filter: file => path.basename(file) !== 'node_modules' });
fs.cpSync(path.join(HERE, 'icons'), path.join(BUILD, 'icons'), { recursive: true });
fs.copyFileSync(path.join(HERE, 'entitlements.mac.plist'), path.join(BUILD, 'entitlements.mac.plist'));
if (system === 'win') {
  // icons/installer.nsh does this for Windows.
  const file = path.join(BUILD, 'package.json');
  const info = JSON.parse(fs.readFileSync(file, 'utf8'));
  delete info.build.fileAssociations;
  fs.writeFileSync(file, JSON.stringify(info, null, 2));
}
const bin = path.join(BUILD, 'resources/carta-backend/bin');
fs.mkdirSync(bin, { recursive: true });
fs.copyFileSync(backend, path.join(bin, system === 'win' ? 'carta_backend.exe' : 'carta_backend'));
fs.chmodSync(path.join(bin, system === 'win' ? 'carta_backend.exe' : 'carta_backend'), 0o755);
fs.cpSync(frontend, path.join(BUILD, 'resources/frontend'), { recursive: true });
// The frontend build has an empty one, which would keep the settings in the page.
fs.copyFileSync(path.join(HERE, 'frontend-config'), path.join(BUILD, 'resources/frontend/config'));
if (values.license) {
  fs.copyFileSync(values.license, path.join(BUILD, 'resources/carta-backend/LICENSE'));
}

const run = (command, args) => execFileSync(command, args, { cwd: BUILD, stdio: 'inherit', shell: process.platform === 'win32' });
run('npm', ['ci', '--no-audit', '--no-fund']);
const options = [`--${system}`, ...(values.test ? ['dir'] : []), `--${arch}`, '--publish', 'never', `-c.extraMetadata.version=${version}`];
if (system === 'mac') {
  options.push(`-c.mac.notarize=${!values.test && Boolean(process.env.APPLE_KEYCHAIN_PROFILE)}`, ...(values.test ? ['-c.mac.identity=null'] : []));
}
run('npx', ['electron-builder', ...options]);
console.log(fs.readdirSync(path.join(BUILD, 'dist')).join('\n'));
