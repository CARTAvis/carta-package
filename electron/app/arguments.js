const fs = require('fs');
const os = require('os');
const path = require('path');
const { fileURLToPath } = require('url');
const minimist = require('minimist');

// The backend options that take no value. Without this list, "--no-log image.fits" would read the file as a value.
const BACKEND_FLAGS = [
  'help', 'version', 'read-only-mode', 'no-frontend', 'no-browser', 'no-database', 'no-runtime-config', 'no-user-config',
  'no-system-config', 'controller-deployment', 'enable-scripting', 'no-log', 'log-performance', 'log-protocol-messages', 'debug-no-auth'
];
const BACKEND_OPTIONS = [
  'top-level-folder', 'frontend-folder', 'browser', 'settings-folder', 'port', 'host', 'http-url-prefix', 'exit-timeout',
  'initial-timeout', 'idle-timeout', 'memory-limit', 'whole-channel-limit', 'threads', 'verbosity'
];

// The options that this app always passes to the backend itself
const OWN_OPTIONS = ['port', 'frontend-folder', 'no-browser', 'enable-scripting', 'inspect'];

/** Where a desktop starts the app, and not the user: on Windows in the folder of the app, or in System32 for an administrator */
const LAUNCHER_FOLDERS = ['/', path.dirname(process.execPath), ...(process.env.SystemRoot ? [path.join(process.env.SystemRoot, 'System32')] : [])];

/** Returns the option with "-" in its name. The backend also takes "_". */
const withHyphens = arg => arg.replace(/^--[^=]+/, name => name.replaceAll('_', '-').replace(/^-+/, '--'));

/**
 * Splits the command line into the files or the folder to open, and the options for the backend.
 *
 * Options of Chromium and Node, such as --no-sandbox or --inspect=<port>, also arrive here. They are not for the backend.
 */
function parseArguments(argv, cwd = process.cwd()) {
  // Remove them first: they take a value only after "=", but minimist would read the file in "--disable-gpu image.fits" as one
  const known = new Set([...BACKEND_FLAGS, ...BACKEND_OPTIONS].map(name => `--${name}`));
  const ownArgv = argv.map(withHyphens).filter(arg => !arg.startsWith('--') || arg === '--inspect' || known.has(arg.split('=')[0]));
  const args = minimist(ownArgv, {
    boolean: [...BACKEND_FLAGS, 'inspect'],
    string: ['_'],
    alias: { h: 'help', v: 'version', p: 'port', t: 'threads' }
  });

  // A file manager can pass file:// URLs
  const paths = args._.filter(Boolean).map(p => path.resolve(cwd, p.startsWith('file://') ? fileURLToPath(p) : p));

  const backendOptions = Object.entries(args)
    .filter(([name, value]) => name.length > 1 && !OWN_OPTIONS.includes(name) && value !== false)
    .map(([name, value]) => (value === true ? `--${name}` : `--${name}=${value}`));

  const result = {
    help: args.help,
    version: args.version,
    inspect: args.inspect,
    port: args.port ? Number(args.port) : null,
    backendOptions,
    files: [],
    isFolderGiven: false,
    folder: LAUNCHER_FOLDERS.some(folder => path.relative(folder, cwd) === '') ? os.homedir() : cwd
  };

  if (paths.length > 0) {
    // An image can also be a folder, such as a CASA image. As in the macOS app, a folder is where the file browser starts
    if (fs.statSync(paths[0]).isDirectory()) {
      result.folder = paths[0];
      result.isFolderGiven = true;
    } else {
      result.files = paths;
      result.folder = path.dirname(paths[0]);
    }
  }
  return result;
}

module.exports = { parseArguments };
