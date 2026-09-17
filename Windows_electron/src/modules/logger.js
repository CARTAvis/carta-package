'use strict';

const fs = require('node:fs');
const path = require('node:path');

function sanitize(fields) {
  return Object.fromEntries(Object.entries(fields || {}).filter(([key]) => !/token|path|file/iu.test(key)));
}

function createLogger(directory) {
  fs.mkdirSync(directory, { recursive: true });
  const logPath = path.join(directory, 'desktop.log');
  const write = (level, event, fields = {}) => {
    const record = JSON.stringify({
      event,
      level,
      timestamp: new Date().toISOString(),
      ...sanitize(fields),
    });
    fs.appendFileSync(logPath, `${record}\n`, { encoding: 'utf8' });
  };
  return {
    error: (event, fields) => write('error', event, fields),
    info: (event, fields) => write('info', event, fields),
    logPath,
    warn: (event, fields) => write('warn', event, fields),
  };
}

module.exports = { createLogger };
