'use strict';

const { pathToFileURL } = require('node:url');

function buildFrontendUrl({ authToken, files = [], indexPath, port }) {
  const frontendUrl = pathToFileURL(indexPath);
  frontendUrl.searchParams.set('socketUrl', `ws://127.0.0.1:${port}`);
  frontendUrl.searchParams.set('token', authToken);
  if (files.length > 0) frontendUrl.searchParams.set('files', files.join(','));
  return frontendUrl.href;
}

module.exports = { buildFrontendUrl };
