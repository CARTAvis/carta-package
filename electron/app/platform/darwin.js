const { app, powerMonitor, TouchBar } = require('electron');
const path = require('path');

let isSessionInactive = false;

const openedFiles = [];

/** Takes the files that the Finder has opened. The first ones come before the app is ready. */
function takeOpenedFiles() {
  return openedFiles.splice(0);
}

/** Calls `openFiles` when the Finder opens files later. It sends them one by one. */
function watchOpenedFiles(openFiles) {
  let timer;
  app.on('open-file', (event, file) => {
    event.preventDefault();
    openedFiles.push(file);
    if (app.isReady()) {
      clearTimeout(timer);
      timer = setTimeout(() => openFiles(takeOpenedFiles()), 100);
    }
  });
}

/** macOS can close the windows when the computer sleeps or another user takes it. The app must stay then. */
function watchSession() {
  for (const event of ['suspend', 'lock-screen', 'user-did-resign-active']) {
    powerMonitor.on(event, () => (isSessionInactive = true));
  }
  for (const event of ['unlock-screen', 'user-did-become-active']) {
    powerMonitor.on(event, () => (isSessionInactive = false));
  }
  powerMonitor.on('resume', () => setTimeout(() => (isSessionInactive = false), 1000));
}

function getTouchBar(icon, openWindow, openManual) {
  const { TouchBarButton, TouchBarSpacer } = TouchBar;
  const space = () => new TouchBarSpacer({ size: 'flexible' });
  return new TouchBar({
    items: [
      space(),
      new TouchBarButton({ icon, iconPosition: 'left', label: 'CARTA', backgroundColor: '#000' }),
      space(),
      new TouchBarButton({ label: 'New CARTA Window', click: () => openWindow() }),
      space(),
      new TouchBarButton({ label: 'CARTA User Manual', click: openManual })
    ]
  });
}

module.exports = {
  takeOpenedFiles,
  watchOpenedFiles,
  onReady: watchSession,
  shouldKeepWindows: () => isSessionInactive,
  prepareWindow: (window, { icon, openWindow, openManual }) => window.setTouchBar(getTouchBar(path.resolve(icon), openWindow, openManual))
};
