'use strict';

const title = document.querySelector('#title');
const message = document.querySelector('#message');
const code = document.querySelector('#code');
const actions = document.querySelector('#actions');

window.cartaDesktop.onStatus((status) => {
  title.textContent = status.title;
  message.textContent = status.message;
  const failed = status.phase === 'error';
  code.hidden = !failed;
  actions.hidden = !failed;
  code.textContent = failed ? status.code : '';
});

document.querySelector('#retry').addEventListener('click', () => window.cartaDesktop.retry());
document.querySelector('#copy').addEventListener('click', async () => {
  await window.cartaDesktop.copyDiagnostics();
  document.querySelector('#copy').textContent = 'Copied';
});
document.querySelector('#help').addEventListener('click', () => window.cartaDesktop.openHelp());
