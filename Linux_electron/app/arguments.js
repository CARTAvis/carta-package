const fs = require('fs');
const os = require('os');
const path = require('path');
const { fileURLToPath } = require('url');
const minimist = require('minimist');

// The backend options that take no value. Without this list, "--no_log image.fits" would read the file as a value.
const BACKEND_FLAGS = [
  'help', 'version', 'no_log', 'log_performance', 'log_protocol_messages', 'no_frontend', 'no_database', 'no_browser',
  'read_only_mode', 'enable_scripting', 'no_user_config', 'no_system_config', 'debug_no_auth', 'no_runtime_config',
  'controller_deployment', 'no_http'
];

// The options that this app always passes to the backend itself
const OWN_OPTIONS = ['port', 'frontend_folder', 'no_browser', 'enable_scripting', 'inspect'];

/**
 * Splits the command line into the files or the folder to open, and the options for the backend.
 *
 * Chromium options, such as --no-sandbox or --ozone-platform, also arrive here. They have a hyphen in their name, and
 * backend options never do.
 */
function parseArguments(argv, cwd = process.cwd()) {
  // Remove them first: they take a value only after "=", but minimist would read the file in "--disable-gpu image.fits" as one
  const ownArgv = argv.filter(arg => !/^--[^=-]+-/.test(arg));
  const args = minimist(ownArgv, {
    boolean: [...BACKEND_FLAGS, 'inspect'],
    string: ['_'],
    alias: { h: 'help', v: 'version', p: 'port', t: 'omp_threads' }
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
    // A desktop launcher can start the app in the root folder
    folder: cwd === '/' ? os.homedir() : cwd
  };

  if (paths.length > 0) {
    // An image can also be a folder, such as a CASA image. As in the macOS app, a folder is where the file browser starts
    if (fs.statSync(paths[0]).isDirectory()) {
      result.folder = paths[0];
    } else {
      result.files = paths;
      result.folder = path.dirname(paths[0]);
    }
  }
  return result;
}

module.exports = { parseArguments };
