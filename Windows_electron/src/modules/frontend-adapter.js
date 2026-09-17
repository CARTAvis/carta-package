'use strict';

const { AppError } = require('./app-error');

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function buildAppendScript(wslPaths) {
  if (!Array.isArray(wslPaths) || wslPaths.some((candidate) => !candidate.startsWith('/'))) {
    throw new AppError('INVALID_FRONTEND_PATH', 'Frontend paths must be absolute WSL paths.');
  }
  const payload = Buffer.from(JSON.stringify(wslPaths), 'utf8').toString('base64');
  return `(async () => {
    if (!globalThis.app || typeof globalThis.app.appendFile !== 'function') {
      return { ready: false, failures: [] };
    }
    const bytes = Uint8Array.from(atob('${payload}'), character => character.charCodeAt(0));
    const paths = JSON.parse(new TextDecoder().decode(bytes));
    const failures = [];
    for (let index = 0; index < paths.length; index += 1) {
      try { await globalThis.app.appendFile(paths[index]); }
      catch (error) { failures.push({ index, message: String(error) }); }
    }
    return { ready: true, failures };
  })();`;
}

async function appendFiles(webContents, wslPaths, { intervalMs = 200, timeoutMs = 30_000 } = {}) {
  const script = buildAppendScript(wslPaths);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await webContents.executeJavaScript(script, true);
    if (result?.ready) return result;
    await delay(intervalMs);
  }
  throw new AppError('FRONTEND_NOT_READY', 'CARTA frontend did not expose its desktop file adapter in time.');
}

module.exports = { appendFiles, buildAppendScript };
