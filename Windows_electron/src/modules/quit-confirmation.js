'use strict';

async function requestQuit({ app, dialog, parentWindow, windowCount }) {
  if (windowCount <= 1) {
    app.quit();
    return;
  }

  const result = await dialog.showMessageBox(parentWindow, {
    type: 'question',
    title: 'Quit CARTA',
    message: 'Are you sure you want to quit CARTA?',
    detail: 'This will close all CARTA windows.',
    buttons: ['Quit CARTA', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });

  if (result.response === 0) app.quit();
}

module.exports = { requestQuit };
