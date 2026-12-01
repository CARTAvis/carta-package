'use strict';

function usableWindow(candidate) {
  return candidate && !candidate.isDestroyed?.() ? candidate : undefined;
}

// Sizes follow the Windows Explorer convention: 1024-based, labelled KB/MB/GB.
function formatBytes(bytes) {
  if (bytes <= 0) return '0 B';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatTimeLeft(seconds) {
  if (!(seconds > 0)) return '';
  if (seconds < 60) return `${Math.ceil(seconds)} sec left`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `${minutes} min left`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `${hours} hr ${rest} min left` : `${hours} hr left`;
}

function updateScript(percent, detail, isComplete) {
  return `
    const bar = document.getElementById('bar');
    bar.value = ${percent};
    document.getElementById('info').textContent = ${JSON.stringify(detail)};
    document.getElementById('title').textContent = ${JSON.stringify(isComplete ? 'Preparing update' : 'Downloading update')};
    document.getElementById('cancel').hidden = ${isComplete};
  `;
}

function setTaskbarProgress(target, progress, mode = 'normal') {
  if (!usableWindow(target) || typeof target.setProgressBar !== 'function') return;
  try {
    target.setProgressBar(progress, { mode });
  } catch {
    // Taskbar progress is optional and must not affect the update flow.
  }
}

function createUpdateProgress({ BrowserWindow, getParentWindow = () => undefined }) {
  let window;
  let state = 'closed';
  let onCancel;
  let onRetry;
  let uiUpdateQueue;
  // The window that owns the taskbar progress, chosen once per open(). Asking
  // getParentWindow() on every update could return the progress window itself
  // (once it has focus) or another CARTA window, leaving a stale indicator.
  let taskbarWindow;
  let lastFraction = 0;

  function close() {
    setTaskbarProgress(taskbarWindow, -1);
    taskbarWindow = undefined;
    lastFraction = 0;
    uiUpdateQueue = undefined;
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
    taskbarWindow = usableWindow(getParentWindow?.());
    setTaskbarProgress(taskbarWindow, 0);
    const html = `<!doctype html>
      <html><head><meta charset="utf-8"><style>
        :root { color-scheme: light dark; font-family: "Segoe UI", sans-serif; }
        * { box-sizing: border-box; }
        body { margin: 0; padding: 20px 22px 18px; overflow: hidden; background: Canvas; color: CanvasText; }
        h2 { margin: 0 0 10px; font-size: 19px; font-weight: 600; }
        p { margin: 0 0 18px; font-size: 13px; color: GrayText; }
        progress { display: block; width: 100%; height: 10px; appearance: none; border: 0; border-radius: 999px; background: #e1e5ea; overflow: hidden; }
        progress::-webkit-progress-bar { background: #e1e5ea; border-radius: 999px; }
        progress::-webkit-progress-value { background: #1677d2; border-radius: 999px; }
        @media (prefers-color-scheme: dark) {
          progress, progress::-webkit-progress-bar { background: #3b4654; }
          progress::-webkit-progress-value { background: #4d9bea; }
        }
        #info, #error { min-height: 16px; margin-top: 9px; font-size: 12px; color: GrayText; }
        #error { color: #b00020; white-space: pre-wrap; overflow-wrap: anywhere; }
        #actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 18px; }
        button { min-width: 80px; min-height: 32px; padding: 5px 14px; }
      </style></head><body>
        <h2 id="title">Downloading update</h2>
        <p>Update to CARTA <span id="version"></span></p>
        <progress id="bar" value="0" max="100" aria-label="Update download progress"></progress>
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
            document.getElementById('title').textContent = 'Downloading update';
            document.getElementById('bar').hidden = false;
            document.getElementById('bar').value = 0;
            document.getElementById('info').hidden = false;
            document.getElementById('info').textContent = 'Starting download…';
            document.getElementById('error').hidden = true;
            document.getElementById('retry').hidden = true;
            document.getElementById('cancel').hidden = false;
          };
          window.showError = (message) => {
            document.getElementById('title').textContent = 'Unable to download update';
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
      ...(taskbarWindow ? { parent: taskbarWindow } : {}),
      width: 430,
      height: 205,
      useContentSize: true,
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
    uiUpdateQueue = { inFlight: false, pending: undefined, target: window };
    window.setMenu(null);
    window.webContents.on('will-navigate', navigate);
    window.once('ready-to-show', () => {
      if (window && !window.isDestroyed()) window.show();
    });
    window.on('closed', () => {
      const wasActive = state === 'downloading' || state === 'error';
      window = undefined;
      state = 'closed';
      if (wasActive) onCancel?.();
    });
    void window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).catch(() => {});
  }

  function isOpen() {
    return Boolean(window && !window.isDestroyed());
  }

  function flushUiUpdate(queue) {
    if (!queue || queue.target !== window || queue.inFlight || !queue.pending || !isOpen()) return;
    const script = queue.pending;
    queue.pending = undefined;
    queue.inFlight = true;
    void queue.target.webContents.executeJavaScript(script, true)
      .catch(() => {})
      .finally(() => {
        queue.inFlight = false;
        flushUiUpdate(queue);
      });
  }

  function queueUiUpdate(script) {
    if (!uiUpdateQueue || !isOpen()) return;
    uiUpdateQueue.pending = script;
    flushUiUpdate(uiUpdateQueue);
  }

  function showDownloading() {
    lastFraction = 0;
    setTaskbarProgress(taskbarWindow, 0);
    queueUiUpdate('window.showDownloading();');
  }

  function update(progress) {
    if (!isOpen()) return;
    const percent = Math.max(0, Math.min(100, Number(progress?.percent) || 0));
    const transferred = Number(progress?.transferred) || 0;
    const total = Number(progress?.total) || 0;
    const bytesPerSecond = Number(progress?.bytesPerSecond) || 0;
    const format = formatBytes;
    const remaining = Math.max(0, total - transferred);
    const timeLeft = formatTimeLeft(bytesPerSecond > 0 ? remaining / bytesPerSecond : 0);
    const eta = timeLeft ? ` • ${timeLeft}` : '';
    const speed = bytesPerSecond > 0 ? ` • ${format(bytesPerSecond)}/s` : '';
    const percentLabel = percent > 0 && percent < 0.1
      ? '<0.1'
      : percent > 0 && percent < 1
        ? percent.toFixed(1)
        : String(Math.round(percent));
    const detail = percent >= 100
      ? `Download complete • ${format(total)} / ${format(total)}`
      : `${percentLabel}% • ${format(transferred)} / ${format(total)}${speed}${eta}`;
    lastFraction = percent / 100;
    setTaskbarProgress(taskbarWindow, lastFraction);
    if (percent >= 100) state = 'preparing';
    queueUiUpdate(updateScript(percent, detail, percent >= 100));
  }

  // Returns false when there is no progress window to show the error in, so
  // the caller can report it another way.
  function showError(message) {
    if (!isOpen()) return false;
    state = 'error';
    // Windows draws nothing for an error state at 0, so keep the bar filled to
    // where the download stopped (or full when it never started).
    setTaskbarProgress(taskbarWindow, lastFraction > 0 ? lastFraction : 1, 'error');
    queueUiUpdate(`window.showError(${JSON.stringify(String(message))});`);
    return true;
  }

  return { close, isOpen, open, showDownloading, showError, update };
}

module.exports = { createUpdateProgress, formatBytes, formatTimeLeft };
