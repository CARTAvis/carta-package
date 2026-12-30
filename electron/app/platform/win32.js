const { dialog } = require('electron');

module.exports = {
  // A program with windows has no terminal on Windows, so nobody would see the message there.
  showStartError: message => dialog.showErrorBox('CARTA', message),
  // The frontend and the file names in its address use "/".
  toFrontendPath: file => file.replace(/\\/g, '/')
};
