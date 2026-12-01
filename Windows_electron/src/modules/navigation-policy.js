'use strict';

const path = require('node:path');
const { fileURLToPath } = require('node:url');

function isInside(directory, candidate) {
  const relative = path.relative(path.resolve(directory), path.resolve(candidate));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

// Decide what a CARTA window may load: local pages from the bundled frontend
// or the desktop UI stay in Electron, web links go to the system browser, and
// everything else is refused.
function classifyNavigation(url, allowedDirectories) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return 'deny';
  }
  if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return 'external';
  if (parsed.protocol !== 'file:') return 'deny';
  let filePath;
  try {
    filePath = fileURLToPath(parsed);
  } catch {
    return 'deny';
  }
  return allowedDirectories.some((directory) => isInside(directory, filePath)) ? 'allow' : 'deny';
}

module.exports = { classifyNavigation };
