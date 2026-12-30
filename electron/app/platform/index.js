/**
 * What differs between the systems. Each file has only what its system needs, and these are the others.
 *
 * An update without `installUpdate` opens the download page.
 */
const DEFAULTS = {
  backendProcess: {},
  hasUpdates: true,
  canReplaceApp: () => false,
  installUpdate: async () => {},
  restart: () => {},
  getMenuItems: () => [],
  onReady: () => {},
  prepareWindow: () => {},
  shouldKeepWindows: () => false,
  showStartError: () => {},
  takeOpenedFiles: () => [],
  toFrontendPath: file => file,
  watchOpenedFiles: () => {}
};

module.exports = { ...DEFAULTS, ...require(`./${process.platform}`) };
