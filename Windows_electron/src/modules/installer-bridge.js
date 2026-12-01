'use strict';

const READY_TIMEOUT_MS = 3_000;

function bridgeHtml(version) {
  return `<!doctype html>
    <html><head><meta charset="utf-8"><style>
      :root { color-scheme: light dark; font-family: "Segoe UI", sans-serif; }
      * { box-sizing: border-box; }
      body { margin: 0; padding: 20px 22px 22px; overflow: hidden; background: Canvas; color: CanvasText; }
      h2 { margin: 0 0 10px; font-size: 19px; font-weight: 600; }
      p { margin: 0 0 18px; font-size: 13px; color: GrayText; }
      .track { position: relative; height: 10px; border-radius: 999px; background: #e1e5ea; overflow: hidden; }
      .track::after { content: ""; position: absolute; inset: 0 auto 0 0; width: 35%; border-radius: 999px; background: #1677d2; animation: slide 1.3s ease-in-out infinite; }
      @keyframes slide { from { transform: translateX(-100%); } to { transform: translateX(290%); } }
      @media (prefers-color-scheme: dark) {
        .track { background: #3b4654; }
        .track::after { background: #4d9bea; }
      }
    </style></head><body>
      <h2>Starting the CARTA installer…</h2>
      <p id="detail"></p>
      <div class="track" role="progressbar" aria-label="Starting the installer"></div>
      <script>
        document.getElementById('detail').textContent = ${JSON.stringify(
          `The CARTA ${version} installer will open in a moment. Windows may take a few seconds to check it first.`,
        )};
      </script>
    </body></html>`;
}

// A small window shown between "Restart now" and the installer's own window,
// so the update does not look like it failed while Windows checks the file.
function createInstallerBridge({ BrowserWindow, readyTimeoutMs = READY_TIMEOUT_MS }) {
  let window;

  function close() {
    if (window && !window.isDestroyed()) window.destroy();
    window = undefined;
  }

  // Resolves once the window is on screen (or after a short timeout, so a
  // window that never paints cannot hold up the update).
  function show({ version } = {}) {
    close();
    const current = new BrowserWindow({
      width: 430,
      height: 120,
      useContentSize: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      closable: false,
      show: false,
      title: 'CARTA update',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    window = current;
    current.setMenu(null);
    current.webContents.on('will-navigate', (event) => event.preventDefault());
    current.on('closed', () => {
      if (window === current) window = undefined;
    });

    const shown = new Promise((resolve) => {
      const timer = setTimeout(resolve, readyTimeoutMs);
      current.once('ready-to-show', () => {
        if (!current.isDestroyed()) current.show();
        clearTimeout(timer);
        resolve();
      });
      current.once('closed', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    void current.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(bridgeHtml(String(version || '')))}`)
      .catch(() => {});
    return shown;
  }

  return { close, show };
}

module.exports = { createInstallerBridge };
