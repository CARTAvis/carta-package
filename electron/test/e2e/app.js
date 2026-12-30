const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const base = require('@playwright/test');

const { expect } = base;

/** The program of the app to test, such as build/dist/linux-unpacked/carta-rust-beta */
const PROGRAM = process.env.CARTA_APP;
/** The unpacked app has no sandbox helper that belongs to root, which some systems need. A server has no graphics card. */
const OPTIONS = process.platform !== 'linux' ? [] : ['--no-sandbox', '--ignore-gpu-blocklist', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const SETTINGS_FOLDER = '.carta-engine';

/** Makes a FITS image of 32 x 32 pixels and `numChannels` channels, where the value of a pixel is its channel. */
function writeFits(filePath, numChannels) {
  const card = (key, value) => `${key.padEnd(8)}= ${String(value).padStart(20)}`.padEnd(80);
  const cards = [card('SIMPLE', 'T'), card('BITPIX', -32), card('NAXIS', 3), card('NAXIS1', 32), card('NAXIS2', 32), card('NAXIS3', numChannels), 'END'.padEnd(80)];
  const data = Buffer.alloc(Math.ceil((32 * 32 * numChannels * 4) / 2880) * 2880);
  for (let i = 0; i < 32 * 32 * numChannels; i++) {
    data.writeFloatBE(Math.floor(i / 1024) + (i % 32) / 100, i * 4);
  }
  fs.writeFileSync(filePath, Buffer.concat([Buffer.from(cards.join('').padEnd(2880)), data]));
}

/** The real app, with a home folder of its own */
class CartaApp {
  constructor(home, data) {
    this.home = home;
    this.data = data;
  }

  /** Starts the app and waits until `numWindows` pages have connected to their backends. */
  async start(numWindows = 1, target) {
    this.app = await base._electron.launch({
      executablePath: PROGRAM,
      args: this.argumentsFor(target),
      cwd: this.data,
      env: this.env,
    });
    // The tests must not open the browser of the user, or wait for a dialog of the system.
    await this.app.evaluate(({ shell, dialog }) => {
      globalThis.openedLinks = [];
      globalThis.messages = [];
      shell.openExternal = async (url) => void globalThis.openedLinks.push(url);
      dialog.showMessageBox = async (...args) => (globalThis.messages.push(args.at(-1).message), { response: 0 });
    });
    await this.expectWindows(numWindows);
  }

  get env() {
    return { ...process.env, HOME: this.home, USERPROFILE: this.home, XDG_CONFIG_HOME: path.join(this.home, '.config') };
  }

  argumentsFor(target) {
    return [...OPTIONS, `--user-data-dir=${path.join(this.home, 'user-data')}`, ...(target ? [target] : [])];
  }

  /** Starts the program again, as a file manager does for a file. It ends at once, and the app that runs opens the file. */
  openFromFileManager(filePath) {
    execFileSync(PROGRAM, this.argumentsFor(filePath), { env: this.env, stdio: 'ignore', timeout: 20000 });
  }

  async expectWindows(numWindows) {
    await expect.poll(async () => {
      const pages = this.pages();
      const states = await Promise.all(pages.map((page) => page.evaluate(() => window.app?.backendService?.connectionStatus).catch(() => undefined)));
      return states.filter((state) => state === 2).length;
    }, { timeout: 30000 }).toBe(numWindows);
  }

  /** The pages of CARTA, without the windows of single widgets */
  pages() {
    return this.app.windows().filter((page) => page.url().includes('/index.html'));
  }

  async openNewWindow() {
    const before = this.pages();
    await this.clickMenu('New CARTA Window');
    await this.expectWindows(before.length + 1);
    return this.pages().find((page) => !before.includes(page));
  }

  clickMenu(label) {
    return this.app.evaluate(({ Menu }, label) => {
      const itemsOf = (menu) => menu.items.flatMap((item) => [item, ...(item.submenu ? itemsOf(item.submenu) : [])]);
      itemsOf(Menu.getApplicationMenu()).find((item) => item.label === label).click();
    }, label);
  }

  /** Opens an image as a user does, in the file browser. */
  async openImage(page, name) {
    const browser = page.locator('.file-browser-dialog');
    // It opens by itself in a window without images.
    const isOpen = await browser.waitFor({ timeout: 5000 }).then(() => true, () => false);
    if (!isOpen) {
      await page.getByRole('menuitem', { name: 'File', exact: true }).click();
      await page.getByRole('menuitem', { name: /^(Open|Append) Image/ }).first().click();
    }
    await browser.getByText(name, { exact: true }).dblclick();
    await expect(browser).toBeHidden();
    await expect.poll(() => this.imagesOf(page)).toContain(name);
  }

  imagesOf(page) {
    return page.evaluate(() => window.app.frames.map((frame) => frame.filename).join());
  }

  setBounds(page, bounds) {
    return this.app.browserWindow(page).then((window) => window.evaluate((win, bounds) => win.setBounds(bounds), bounds));
  }

  close(page) {
    return this.app.browserWindow(page).then((window) => window.evaluate((win) => win.close()));
  }

  /** What each window shows and how wide it is, such as "900: a.fits" */
  async describeWindows() {
    const texts = await Promise.all(this.pages().map(async (page) => {
      const width = await (await this.app.browserWindow(page)).evaluate((win) => win.getBounds().width);
      return `${width}: ${await this.imagesOf(page)}`;
    }));
    return texts.sort();
  }

  async waitForExit(action) {
    const exit = new Promise((resolve) => this.app.process().once('exit', resolve));
    await action().catch(() => {}); // The app can end before it answers
    await exit;
    this.app = undefined;
  }

  quit() {
    return this.waitForExit(() => this.app.evaluate(({ app }) => app.quit()));
  }

  /** Does what "Restart Now" does after an update, because a test cannot install one. */
  markUpdate() {
    fs.writeFileSync(path.join(this.home, 'user-data', 'windows.json.restore'), '');
  }

  /** The process IDs of the backends of this app. The data folder is only in their command lines. */
  backends() {
    try {
      if (process.platform === 'win32') {
        const script = `Get-CimInstance Win32_Process -Filter "Name='carta_backend.exe'" | Where-Object { $_.CommandLine -like '*${this.data}*' } | ForEach-Object { $_.ProcessId }`;
        return execFileSync('powershell', ['-NoProfile', '-Command', script]).toString().split(/\s+/).filter(Boolean).map(Number);
      }
      return execFileSync('pgrep', ['-f', `carta_backend.*${this.data}`]).toString().trim().split('\n').map(Number);
    } catch {
      return [];
    }
  }
}

const test = base.test.extend({
  carta: async ({}, use) => {
    if (!PROGRAM) {
      throw new Error('Set CARTA_APP to the program of the app.');
    }
    const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'carta-app-')));
    const data = path.join(home, 'data');
    fs.mkdirSync(data);
    writeFits(path.join(data, 'cube.fits'), 6);
    writeFits(path.join(data, 'plane.fits'), 1);
    fs.mkdirSync(path.join(home, SETTINGS_FOLDER, 'config'), { recursive: true });
    fs.writeFileSync(path.join(home, SETTINGS_FOLDER, 'config', 'preferences.json'), JSON.stringify({ version: 2, telemetryConsentShown: true, telemetryMode: 'none' }));
    const carta = new CartaApp(home, data);
    await use(carta);
    if (carta.app) {
      await carta.quit();
    }
    // A backend has two seconds to end.
    await expect.poll(() => carta.backends()).toEqual([]);
    fs.rmSync(home, { recursive: true, force: true });
  },
});

module.exports = { test, expect };
