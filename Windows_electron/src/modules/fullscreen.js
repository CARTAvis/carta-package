'use strict';

function isDestroyed(window) {
  return typeof window.isDestroyed === 'function' && window.isDestroyed();
}

function toggleFullscreen(window) {
  if (!window || isDestroyed(window)) return;
  window.setFullScreen(!window.isFullScreen());
}

function installFullscreenEscape(window) {
  if (!window?.webContents?.on) return;

  window.webContents.on('before-input-event', (event, input) => {
    if (
      input.type === 'keyDown' &&
      input.key === 'Escape' &&
      !isDestroyed(window) &&
      window.isFullScreen()
    ) {
      event.preventDefault();
      window.setFullScreen(false);
    }
  });
}

module.exports = { installFullscreenEscape, toggleFullscreen };
