'use strict';

function parentWindowOptions(getParentWindow) {
  const parent = getParentWindow?.();
  return parent && !parent.isDestroyed() ? { parent } : {};
}

function updateScript(percent, detail) {
  return `
    const bar = document.getElementById('bar');
    bar.value = ${percent};
    document.getElementById('info').textContent = ${JSON.stringify(detail)};
  `;
}

function createUpdateProgress({ BrowserWindow, getParentWindow = () => undefined }) {
  let window;
  let state = 'closed';
  let onCancel;
  let onRetry;

  function close() {
    state = 'closed';
    onCancel = undefined;
    onRetry = undefined;
    if (window && !window.isDestroyed()) window.destroy();
    window = undefined;
  }

  function navigate(event, navigationUrl) {
    const parsed = new URL(navigationUrl);
    if (parsed.protocol !== 'carta-update:') {
      event.preventDefault();
      return;
    }
    event.preventDefault();
    if (parsed.hostname === 'cancel') {
      state = 'cancelling';
      onCancel?.();
    } else if (parsed.hostname === 'retry') {
      state = 'downloading';
      onRetry?.();
    }
  }

  function open({ version, onCancel: cancel, onRetry: retry }) {
    close();
    onCancel = cancel;
    onRetry = retry;
    state = 'downloading';
    const html = `<!doctype html>
      <html><head><meta charset="utf-8"><style>
        :root { color-scheme: light dark; font-family: "Segoe UI", sans-serif; }
        body { margin: 0; padding: 22px; background: Canvas; color: CanvasText; }
        h2 { margin: 0 0 14px; font-size: 17px; font-weight: 600; }
        p { margin: 0 0 14px; font-size: 13px; }
        progress { width: 100%; height: 12px; }
        #info, #error { margin-top: 8px; font-size: 12px; color: GrayText; }
        #error { color: #b00020; white-space: pre-wrap; overflow-wrap: anywhere; }
        #actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 18px; }
        button { min-width: 80px; padding: 6px 14px; }
      </style></head><body>
        <h2 id="title">Downloading CARTA update</h2>
        <p>Version <span id="version"></span></p>
        <progress id="bar" value="0" max="100"></progress>
        <div id="info">Starting download…</div>
        <div id="error" hidden></div>
        <div id="actions">
          <button id="retry" hidden>Retry</button>
          <button id="cancel">Cancel</button>
        </div>
        <script>
          document.getElementById('version').textContent = ${JSON.stringify(String(version || 'update'))};
          document.getElementById('cancel').onclick = () => { window.location.href = 'carta-update://cancel'; };
          document.getElementById('retry').onclick = () => { window.location.href = 'carta-update://retry'; };
          window.showDownloading = () => {
            document.getElementById('title').textContent = 'Downloading CARTA update';
            document.getElementById('bar').hidden = false;
            document.getElementById('bar').value = 0;
            document.getElementById('info').hidden = false;
            document.getElementById('info').textContent = 'Starting download…';
            document.getElementById('error').hidden = true;
            document.getElementById('retry').hidden = true;
            document.getElementById('cancel').hidden = false;
          };
          window.showError = (message) => {
            document.getElementById('title').textContent = 'CARTA update download failed';
            document.getElementById('bar').hidden = true;
            document.getElementById('info').hidden = true;
            const error = document.getElementById('error');
            error.hidden = false;
            error.textContent = message;
            document.getElementById('retry').hidden = false;
            document.getElementById('cancel').hidden = false;
          };
        </script>
      </body></html>`;

    window = new BrowserWindow({
      ...parentWindowOptions(getParentWindow),
      width: 430,
      height: 230,
      resizable: false,
      minimizable: false,
      maximizable: false,
      show: false,
      title: 'CARTA update',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    window.setMenu(null);
    window.webContents.on('will-navigate', navigate);
    window.once('ready-to-show', () => {
      if (window && !window.isDestroyed()) window.show();
    });
    window.on('closed', () => {
      const wasActive = state !== 'closed' && state !== 'cancelling';
      window = undefined;
      state = 'closed';
      if (wasActive) onCancel?.();
    });
    void window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).catch(() => {});
  }

  function isOpen() {
    return Boolean(window && !window.isDestroyed());
  }

  function showDownloading() {
    if (isOpen()) void window.webContents.executeJavaScript('window.showDownloading();', true).catch(() => {});
  }

  function update(progress) {
    if (!isOpen()) return;
    const percent = Math.max(0, Math.min(100, Number(progress?.percent) || 0));
    const transferred = Number(progress?.transferred) || 0;
    const total = Number(progress?.total) || 0;
    const bytesPerSecond = Number(progress?.bytesPerSecond) || 0;
    const format = (bytes) => bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    const detail = `${Math.round(percent)}% • ${format(transferred)} / ${format(total)} • ${format(bytesPerSecond)}/s`;
    void window.webContents.executeJavaScript(updateScript(percent, detail), true).catch(() => {});
  }

  function showError(message) {
    if (!isOpen()) return;
    state = 'error';
    void window.webContents.executeJavaScript(`window.showError(${JSON.stringify(String(message))});`, true).catch(() => {});
  }

  return { close, isOpen, open, showDownloading, showError, update };
}

module.exports = { createUpdateProgress };
