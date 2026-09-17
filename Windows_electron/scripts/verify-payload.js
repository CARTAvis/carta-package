'use strict';

const fs = require('node:fs');
const path = require('node:path');

const projectRoot = path.join(__dirname, '..');
const required = [
  'carta/bin/carta_backend',
  'carta/lib',
  'carta/etc/data',
  'carta/share/carta/frontend/index.html',
  'carta/carta.png',
  'src/resources/carta-launcher.sh',
];

const missing = required.filter((relativePath) => !fs.existsSync(path.join(projectRoot, relativePath)));
if (missing.length > 0) {
  console.error(`CARTA payload is incomplete:\n${missing.map((item) => `- ${item}`).join('\n')}`);
  process.exit(1);
}
console.log('CARTA payload structure is complete.');
