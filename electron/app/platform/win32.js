const { dialog } = require('electron');

module.exports = {
  // Otherwise the system ends the server together with an app that crashes, before it can remove its files. It ends by its stdin.
  backendProcess: { detached: true },
  // A program with windows has no terminal on Windows, so nobody would see the message there.
  showStartError: message => dialog.showErrorBox('CARTA', message),
  // The frontend and the file names in its address use "/".
  toFrontendPath: file => file.replace(/\\/g, '/')
};
