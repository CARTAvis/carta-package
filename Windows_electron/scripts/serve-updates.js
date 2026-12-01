'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { pipeline, Transform } = require('node:stream');

const contentTypes = new Map([
  ['.blockmap', 'application/octet-stream'],
  ['.exe', 'application/vnd.microsoft.portable-executable'],
  ['.yml', 'text/yaml; charset=utf-8'],
]);

function parseThrottleKbps(value) {
  if (value == null || value === '') return 0;
  const kbps = Number(value);
  if (!Number.isFinite(kbps) || kbps < 0) {
    throw new Error('The bandwidth limit must be a non-negative number of KB/s.');
  }
  return kbps;
}

function parsePort(value) {
  if (value == null || value === '') return 8080;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error('The update server port must be an integer from 1 to 65535.');
  }
  return port;
}

function createThrottle(bytesPerSecond) {
  if (bytesPerSecond <= 0) return undefined;
  let timer;
  return new Transform({
    transform(chunk, _encoding, callback) {
      const delayMs = Math.ceil(chunk.length * 1_000 / bytesPerSecond);
      timer = setTimeout(() => {
        timer = undefined;
        callback(null, chunk);
      }, delayMs);
    },
    destroy(error, callback) {
      if (timer) clearTimeout(timer);
      timer = undefined;
      callback(error);
    },
  });
}

function createUpdateServer({ root: updateRoot, throttleBytesPerSecond }) {
  return http.createServer((request, response) => {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
    } catch {
      response.writeHead(400).end('Bad request');
      return;
    }
    const filePath = path.resolve(updateRoot, `.${pathname}`);
    const relative = path.relative(updateRoot, filePath);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      response.writeHead(403).end('Forbidden');
      return;
    }
    fs.stat(filePath, (statError, stat) => {
      if (statError || !stat.isFile()) {
        response.writeHead(404).end('Not found');
        return;
      }
      response.writeHead(200, {
        'Cache-Control': 'no-store',
        'Content-Length': stat.size,
        'Content-Type': contentTypes.get(path.extname(filePath)) || 'application/octet-stream',
      });
      const throttle = createThrottle(throttleBytesPerSecond);
      const streams = [fs.createReadStream(filePath), ...(throttle ? [throttle] : []), response];
      // pipeline() tears down every stream on a read error or a client
      // disconnect instead of leaving an unhandled 'error' to crash the server.
      pipeline(...streams, (error) => {
        if (error && error.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
          console.error(`Failed to serve ${pathname}: ${error.message}`);
        }
      });
    });
  });
}

function start() {
  const updateRoot = path.resolve(process.argv[2] || path.join(__dirname, '..', 'dist'));
  const updatePort = parsePort(process.argv[3]);
  // A command-line limit wins over the environment variable.
  const updateThrottleKbps = process.argv[4] ?? process.env.CARTA_UPDATE_THROTTLE_KBPS ?? '';
  const throttle = parseThrottleKbps(updateThrottleKbps);
  const server = createUpdateServer({
    root: updateRoot,
    throttleBytesPerSecond: throttle * 1024,
  });

  server.listen(updatePort, '127.0.0.1', () => {
    console.log(`Serving updater fixtures from ${updateRoot}`);
    console.log(`Bandwidth limit: ${throttle > 0 ? `${throttle} KB/s` : 'unlimited'}`);
    console.log(`CARTA_UPDATE_URL=http://127.0.0.1:${updatePort}`);
  });
  return server;
}

if (require.main === module) start();

module.exports = { createThrottle, createUpdateServer, parsePort, parseThrottleKbps, start };
