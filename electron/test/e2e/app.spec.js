const fs = require('fs');
const path = require('path');
const { test, expect } = require('./app');

test('opens an image in the file browser, and ends the backend with the app', async ({ carta }) => {
  await carta.start();
  const [page] = carta.pages();
  await carta.openImage(page, 'cube.fits');
  expect(carta.backends()).toHaveLength(1);
  await carta.quit();
  await expect.poll(() => carta.backends()).toEqual([]);
});

test.describe('With two windows', () => {
  let first, second;

  test.beforeEach(async ({ carta }) => {
    await carta.start();
    [first] = carta.pages();
    await carta.openImage(first, 'cube.fits');
    await carta.setBounds(first, { x: 60, y: 60, width: 1200, height: 700 });
    second = await carta.openNewWindow();
    await carta.openImage(second, 'plane.fits');
    await carta.setBounds(second, { x: 120, y: 100, width: 1000, height: 650 });
  });

  test('brings both back, also a change just before the end', async ({ carta }) => {
    await first.evaluate(() => window.app.activeFrame.setChannel(4));
    await carta.quit();
    await carta.start(2);
    await expect.poll(() => carta.describeWindows()).toEqual(['1000: plane.fits', '1200: cube.fits']);
    const channels = await Promise.all(carta.pages().map((page) => page.evaluate(() => window.app.activeFrame.requiredChannel)));
    expect(channels.sort()).toEqual([0, 4]);
  });

  test('brings both back once after an update, also if the user wants a new start', async ({ carta }) => {
    await first.evaluate(() => window.app.preferenceStore.setPreference('lastSession', 'never'));
    await carta.quit();
    carta.markUpdate();
    await carta.start(2);
    await expect.poll(() => carta.describeWindows()).toEqual(['1000: plane.fits', '1200: cube.fits']);
    await carta.quit();
    await carta.start(1);
    expect(await carta.imagesOf(carta.pages()[0])).toBe('');
  });

  test('does not bring back a window that the user closed', async ({ carta }) => {
    await carta.close(first);
    await expect.poll(() => carta.pages().length).toBe(1);
    await carta.quit();
    await carta.start(1);
    await expect.poll(() => carta.describeWindows()).toEqual(['1000: plane.fits']);
  });

  test('ends when the last window closes, and brings it back', async ({ carta }) => {
    await carta.close(first);
    await expect.poll(() => carta.pages().length).toBe(1);
    await carta.waitForExit(() => carta.close(second));
    await carta.start(1);
    await expect.poll(() => carta.describeWindows()).toEqual(['1000: plane.fits']);
  });

  test('opens one more window for a folder from the command line', async ({ carta }) => {
    await carta.quit();
    await carta.start(3, carta.data);
    await expect.poll(async () => (await Promise.all(carta.pages().map((page) => carta.imagesOf(page)))).sort()).toEqual(['', 'cube.fits', 'plane.fits']);
  });

  test('closes a window for a script, and keeps its session', async ({ carta }) => {
    await first.evaluate(() => window.app.scripting.closeWindow());
    await expect.poll(() => carta.pages().length).toBe(1);
    await expect.poll(() => carta.backends().length).toBe(1);
    await second.getByRole('menuitem', { name: 'File', exact: true }).click();
    await second.getByRole('menuitem', { name: 'Recently Closed' }).hover();
    await expect(second.getByRole('menuitem', { name: 'cube.fits' })).toBeVisible();
  });

  test('opens one more window for a file', async ({ carta }) => {
    await carta.quit();
    await carta.start(3, path.join(carta.data, 'plane.fits'));
    await expect.poll(async () => (await carta.describeWindows()).map((text) => text.split(': ')[1]).sort()).toEqual(['cube.fits', 'plane.fits', 'plane.fits']);
  });
});

test('opens a file from the file manager in a window of its own', async ({ carta }) => {
  await carta.start();
  carta.openFromFileManager(path.join(carta.data, 'cube.fits'));
  await carta.expectWindows(2);
  await expect.poll(async () => (await Promise.all(carta.pages().map((page) => carta.imagesOf(page)))).sort()).toEqual(['', 'cube.fits']);
});

test('opens files that the Finder sends', async ({ carta }) => {
  test.skip(process.platform !== 'darwin', 'Only macOS sends files');
  await carta.start();
  await carta.app.evaluate(({ app }, files) => files.forEach((file) => app.emit('open-file', { preventDefault() {} }, file)), ['cube.fits', 'plane.fits'].map((name) => path.join(carta.data, name)));
  await carta.expectWindows(2);
  await expect.poll(async () => (await Promise.all(carta.pages().map((page) => carta.imagesOf(page)))).sort()).toEqual(['', 'cube.fits,plane.fits']);
});

test('lists closed sessions, and opens one in a new window', async ({ carta }) => {
  await carta.start();
  const [page] = carta.pages();
  await carta.openImage(page, 'plane.fits');
  const closed = await carta.openNewWindow();
  await carta.openImage(closed, 'cube.fits');
  await carta.close(closed);
  await expect.poll(() => carta.pages().length).toBe(1);
  await page.getByRole('menuitem', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Recently Closed' }).hover();
  await page.getByRole('menuitem', { name: 'cube.fits' }).click();
  await carta.expectWindows(2);
  await expect.poll(async () => (await Promise.all(carta.pages().map((other) => carta.imagesOf(other)))).sort()).toEqual(['cube.fits', 'plane.fits']);
});

test('shows the help of a widget in the app, and opens links in the browser', async ({ carta }) => {
  await carta.start();
  const [page] = carta.pages();
  await carta.openImage(page, 'cube.fits');
  await page.locator('[data-testid*="help-button"]').first().click();
  await expect(page.locator('.bp6-drawer iframe')).toHaveAttribute('src', /^https:\/\/carta\.readthedocs\.io\//);
  // A click next to it closes it. The manual can take the focus, and then the Escape key does not arrive.
  const { x, width } = await page.locator('.bp6-drawer').boundingBox();
  await page.mouse.click(x > 40 ? 20 : x + width + 20, 300);
  await expect(page.locator('.bp6-drawer')).toBeHidden();
  await page.getByRole('menuitem', { name: 'Help', exact: true }).click();
  await page.getByRole('menuitem', { name: 'About' }).click();
  await page.getByRole('link', { name: /Academia Sinica|ASIAA/ }).first().click();
  await expect.poll(() => carta.app.evaluate(() => globalThis.openedLinks)).toEqual(['https://www.asiaa.sinica.edu.tw/']);
  expect(carta.app.windows()).toHaveLength(1);
});

test('opens a workspace in a window of its size, with a backend of its own', async ({ carta }) => {
  await carta.start();
  const [page] = carta.pages();
  await carta.openImage(page, 'cube.fits');
  expect(await page.evaluate(() => window.app.saveWorkspace('test'))).toBe(true);
  await page.evaluate(() => {
    const url = new URL(window.location.href);
    url.searchParams.set('workspace', 'test');
    window.open(url.href, '_blank', 'popup,width=1100,height=640');
  });
  await carta.expectWindows(2);
  const opened = carta.pages().find((other) => other !== page);
  await expect.poll(() => carta.imagesOf(opened)).toBe('cube.fits');
  // On a scaled screen of Windows, Electron makes the page up to 2 pixels larger.
  const size = await opened.evaluate(() => [window.innerWidth, window.innerHeight]);
  expect(Math.abs(size[0] - 1100)).toBeLessThanOrEqual(2);
  expect(Math.abs(size[1] - 640)).toBeLessThanOrEqual(2);
  expect(carta.backends()).toHaveLength(2);
});

test('saves every file of an export', async ({ carta }) => {
  await carta.start();
  await carta.app.evaluate(({ dialog }, folder) => {
    dialog.showSaveDialog = async (...args) => ({ canceled: false, filePath: `${folder}/${args.at(-1).defaultPath.split(/[\\/]/).pop()}` });
  }, carta.home);
  await carta.pages()[0].evaluate(() => {
    for (const name of ['q.tsv', 'u.tsv']) {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([name]));
      link.download = name;
      link.click();
    }
  });
  const contentOf = (name) => (fs.existsSync(path.join(carta.home, name)) ? fs.readFileSync(path.join(carta.home, name), 'utf8') : '');
  await expect.poll(() => [contentOf('q.tsv'), contentOf('u.tsv')]).toEqual(['q.tsv', 'u.tsv']);
});

test('says that the server has stopped', async ({ carta }) => {
  await carta.start();
  carta.backends().forEach((id) => process.kill(id, 'SIGKILL'));
  await expect.poll(() => carta.app.evaluate(() => globalThis.messages)).toEqual(['The server of CARTA has stopped.']);
});

test('leaves no server behind when the app is killed', async ({ carta }) => {
  await carta.start();
  expect(carta.backends()).toHaveLength(1);
  // On Windows, Playwright starts the app through a shell, and `carta.app.process()` is that shell.
  const id = await carta.app.evaluate(() => process.pid);
  await carta.waitForExit(async () => process.kill(id, 'SIGKILL'));
  await expect.poll(() => carta.backends()).toEqual([]);
});

test('offers the new functions until the user closes the button in one window', async ({ carta }) => {
  await carta.start();
  const [first] = carta.pages();
  const second = await carta.openNewWindow();
  const buttons = [first, second].map((page) => page.getByTestId('whats-new'));
  await Promise.all(buttons.map((button) => expect(button).toBeVisible()));
  // The file browser of a window without images covers the button.
  await buttons[0].getByRole('button', { name: "Close what's new" }).dispatchEvent('click');
  await Promise.all(buttons.map((button) => expect(button).toBeHidden()));
  await carta.quit();
  await carta.start(2);
  await expect(carta.pages()[0].locator('.root-menu')).toBeVisible();
  await carta.pages()[0].waitForFunction(() => window.app.whatsNewStore.isStarted);
  await expect(carta.pages()[0].getByTestId('whats-new')).toBeHidden();
});
