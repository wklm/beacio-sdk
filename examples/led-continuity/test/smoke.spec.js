// The real page against a stub of navigator.bluetooth, the standard Web Bluetooth API
// plus beacio's backgroundSync. It does not prove radio behaviour or iOS background timing.
import { test, expect as baseExpect } from '@playwright/test';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { serveDemo } from './fixture.js';

const here = (path) => new URL(path, import.meta.url);
const SERVICE = '0000fff0-0000-1000-8000-00805f9b34fb';
const TICK_MS = 2000; // blink.js: one command every 2 s, in both modes
const expect = baseExpect.configure({ timeout: 4 * TICK_MS + 7000 }); // room for a skipped tick or two

// Full Chromium (new headless) fetches page icons, unlike chromium-headless-shell.
test.use({ channel: 'chromium' });

test('guides each step, blinks in both modes and stops cleanly', async ({ page }) => {
  test.setTimeout(120_000); // real time: each write takes 2.1 s and the page ticks every 2 s
  const served = await serveDemo(page);
  const ble = (key) => page.evaluate((k) => window.__ble[k], key);
  const flag = (key) => page.evaluate((k) => sessionStorage.setItem(k, '1'), key);
  const button = page.locator('#go');
  const lamp = page.getByRole('img', { name: /^LED/ });
  const steps = page.locator('#steps li.now');
  const card = page.locator('#now');
  const banner = page.getByRole('alert');
  const message = page.locator('#msg');
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  const hideAndReturn = () => page.evaluate(() => {
    for (const hidden of [true, false]) {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
      document.dispatchEvent(new Event('visibilitychange'));
    }
  });
  const connect = async () => {
    await page.getByRole('button', { name: 'Connect' }).click();
    await expect(lamp).toHaveAccessibleName(/LED (on|off|value unknown)/);
    await expect(button).toHaveText(/Start blinking|Stop/); // connectLed() has finished and rendered
  };

  await test.step('the README pictures are the ones on the page', async () => {
    const html = await readFile(here('../index.html'), 'utf8');
    for (const name of ['flow.svg', 'timeline.svg']) {
      const file = await readFile(here(`../${name}`), 'utf8');
      // The file adds only its namespace and its own light and dark colours.
      const inline = file.replace(' xmlns="http://www.w3.org/2000/svg"', '').replace(/<style>.*<\/style>\n/, '').trim();
      expect(html).toContain(inline);
    }
  });

  await test.step('shows the seven steps, the two pictures and the facts', async () => {
    await page.goto('https://led.test/');
    await expect(lamp).toHaveAccessibleName('LED not connected');
    await expect(page.locator('#steps li')).toHaveCount(7);
    // Each step says what you see; step 5, with the page hidden, says to watch the LED itself.
    await expect(page.locator('#steps .see')).toHaveText([
      /^You see /, /^You see /, /^You see /, /^You see /, /^Watch the LED\. /, /^You see /, /^You see /]);
    await expect(steps).toHaveText([/^1For Background continuity, open the beacio app first\./, /^2Tap Connect/]);
    await expect(card).toContainText('Tap Connect');
    // Only Background continuity needs beacio's app, opened shortly before Start, and iOS 26.
    await expect(card).toContainText('tap Start blinking within 10 minutes. Background continuity works from iOS 26.');
    await expect(page.getByRole('img', { name: /^Who does what: this page/ })).toBeVisible();
    await expect(page.getByRole('img', { name: /^Timeline: while the page is visible, the page and the beacio program blink alike/ })).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: 'not an iOS limit' })).toBeVisible();
    await expect(banner).toBeHidden(); // nothing left running
  });

  await test.step('app.js loads blink.js, and Pages publishes every file the page loads', async () => {
    expect([...new Set(served)].sort()).toEqual(['app.js', 'blink.js', 'index.html']);
    const workflow = await readFile(here('../../../.github/workflows/led-continuity-pages.yml'), 'utf8');
    const publish = workflow.split('\n').find((line) => line.includes('mkdir _site'));
    for (const file of served) expect(publish).toContain(` examples/led-continuity/${file} `);
  });

  await test.step('a connect that fails after gatt.connect() drops the link and keeps the error', async () => {
    await page.evaluate(() => { window.__ble.failService = true; });
    await page.getByRole('button', { name: 'Connect' }).click();
    await expect.poll(() => ble('disconnects')).toBe(1); // the page dropped the half-made link
    await expect(message).toHaveText('No Services matching UUID found in Device.'); // still, after the event
    await hideAndReturn();
    await expect(lamp).toHaveAccessibleName('LED not connected');
    await expect(button).toHaveText('Connect');
    await expect(steps).toHaveText([/^1For Background continuity, open the beacio app first\./, /^2Tap Connect/]);
    expect(pageErrors).toEqual([]);
  });

  await test.step('connects from the tap', async () => {
    await connect();
    expect(await ble('requestOptions')).toEqual({ filters: [{ services: [SERVICE] }] });
    expect(await ble('inTap')).toBe(true);
    await expect(lamp).toHaveAccessibleName('LED value unknown'); // BE AC
    await expect(button).toHaveText('Start blinking');
    await expect(steps).toHaveText([/^3Pick/, /^4Tap Start/]);
  });

  await test.step('foreground only: the page blinks, one write at a time, and Stop waits for the one in flight', async () => {
    await button.click();
    await expect(lamp).toHaveAccessibleName('LED on'); // from the echoed notification, delivered twice
    await expect(steps).toHaveText([/^5Leave Safari/]);
    await expect(card).toContainText('Leave Safari');
    await expect(card).toContainText('Foreground only: it slows, then stops.');
    await expect.poll(async () => (await ble('writes')).length).toBeGreaterThanOrEqual(3);
    expect((await ble('writes')).slice(0, 3)).toEqual([[1], [0], [1]]);
    await expect(lamp).toHaveAccessibleName(/LED (on|off)/); // the lamp follows each notified value
    await page.waitForFunction(() => window.__ble.busy); // a write is in flight
    await hideAndReturn(); // the page must not read now: that read would overlap the write
    await expect(steps).toHaveText([/^6Come back/, /^7Tap Stop/]);
    await page.waitForFunction(() => window.__ble.busy);
    await page.getByRole('button', { name: 'Stop' }).click();
    await expect(button).toHaveText('Start blinking');
    const count = (await ble('writes')).length;
    await page.waitForTimeout(TICK_MS + 200); // longer than one tick
    const writes = await ble('writes');
    expect(writes.length).toBe(count);
    expect(writes.at(-1)).toEqual([0]);
    expect(await ble('overlaps')).toBe(0); // no write ever started while another was pending
    await expect(lamp).toHaveAccessibleName('LED off');
    await expect(message).toBeEmpty();
  });

  await test.step('background continuity: beacio runs the program; Stop unregisters before off', async () => {
    await page.getByRole('radio', { name: 'Background continuity' }).check();
    await button.click();
    await expect(page.locator('#app')).toHaveAttribute('data-state', 'background');
    await expect(button).toHaveText('Stop');
    expect(await ble('programs')).toEqual([{ deviceId: 'led-device', program: {
      deviceId: 'led-device', characteristicId: 'led-instance-id', activeWhen: 'always',
      cycle: { frames: [[1], [0]], timer: { cadence: 'uniform', everyMs: 2000 } } } }]);
    const writes = (await ble('writes')).length;
    await hideAndReturn();
    await page.waitForTimeout(TICK_MS + 200); // longer than one tick
    expect((await ble('writes')).length).toBe(writes); // the page itself writes nothing
    expect(await ble('registered')).toBe(true); // hiding the page never stops it
    await expect(steps).toHaveText([/^6Come back/, /^7Tap Stop/]);
    await expect(card).toContainText('Leaving the page never stops a background program.');
    await button.click();
    await expect(button).toHaveText('Start blinking');
    expect((await ble('order')).slice(-3)).toEqual(['register', 'unregister', 'write:0']);
    await expect(page.locator('#fg-input')).toBeChecked();
  });

  await test.step('on load, a program from an earlier visit gets a banner with one Stop', async () => {
    await page.getByRole('radio', { name: 'Background continuity' }).check();
    await button.click();
    await expect(page.locator('#app')).toHaveAttribute('data-state', 'background');
    await expect(button).toHaveText('Stop');
    await page.reload();
    await expect(banner).toContainText('This page saved a blink program from your last visit');
    await expect(button).toBeHidden(); // the banner's Stop is the only action
    await expect(steps).toHaveText([/^7Tap Stop/]);
    await page.getByRole('button', { name: 'Stop' }).click();
    await expect(banner).toBeHidden();
    expect(await ble('registered')).toBe(false);
    await expect(button).toHaveText('Connect');
    // Not connected, so no off was sent: the page says so instead of looking like a fresh load.
    expect(await ble('order')).toEqual(['unregister']);
    await expect(message).toHaveText('Stopped. The LED keeps its last state.');
  });

  await test.step('a connection without this page’s record is left alone', async () => {
    await page.evaluate(() => { window.__ble.registered = true; });
    await connect();
    await expect(lamp).toHaveAccessibleName('LED off');
    await expect(banner).toBeHidden();
    await expect(message).toContainText('background settings in beacio');
    await page.getByRole('radio', { name: 'Background continuity' }).check();
    await button.click();
    await expect(button).toBeEnabled();
    await expect(message).toContainText('background settings in beacio');
    expect(await ble('registered')).toBe(true);
    expect(await ble('order')).toEqual(['unregister']); // only the previous step
  });

  await test.step('without backgroundSync, only foreground is offered', async () => {
    await flag('noPrograms');
    await page.reload();
    await connect();
    await expect(page.getByRole('group')).toBeEnabled(); // so the radio below is disabled on its own
    await expect(page.getByRole('radio', { name: 'Background continuity' })).toBeDisabled();
    await expect(page.getByRole('radio', { name: 'Foreground only' })).toBeChecked();
    await button.click();
    await expect(lamp).toHaveAccessibleName('LED on');
    await page.getByRole('button', { name: 'Stop' }).click();
    await expect(button).toHaveText('Start blinking');
  });

  await test.step('a failed write stops the page blinking and shows the error', async () => {
    await button.click();
    await page.evaluate(() => { window.__ble.failNext = true; });
    await expect(message).toHaveText('GATT Server is disconnected. Cannot perform GATT operations.');
    await expect(button).toHaveText('Start blinking');
    const count = (await ble('writes')).length;
    await page.waitForTimeout(TICK_MS + 200); // longer than one tick
    expect((await ble('writes')).length).toBe(count); // the timer stopped
  });

  await test.step('without navigator.bluetooth, Connect points to the setup', async () => {
    await flag('noBluetooth');
    await page.reload();
    await button.click();
    await expect(page.getByRole('link', { name: 'Set up beacio' })).toBeVisible();
    await expect(steps).toHaveText([/^1For Background continuity, open the beacio app first\./]);
    await expect(message).toBeEmpty();
    expect(pageErrors).toEqual([]);
  });
});

// Playwright routing turns off the HTTP cache. Use a loopback server and keep one
// browser context across the deployment, just like revisiting the GitHub Pages site.
const revision = '2.2.4.1';
for (const entry of ['index.html', '?v=' + revision]) {
  test('a cached previous demo cannot supply either module to the new Stop controls at ' + entry, async ({ page }) => {
    const root = '/beacio-sdk/';
    const old = {
      'index.html': '<script type="module" src="app.js"></script>',
      'app.js': "import './blink.js'; window.oldApp = true;",
      'blink.js': 'window.oldBlink = true;',
    };
    const current = new Map();
    for (const name of Object.keys(old)) current.set(name, await readFile(here('../' + name)));
    const modules = [];
    let deployed = false;
    const server = createServer((request, response) => {
      const url = new URL(request.url, 'http://127.0.0.1');
      const name = url.pathname.slice(root.length) || 'index.html';
      if (!url.pathname.startsWith(root) || !current.has(name)) return response.writeHead(404).end();
      const script = name.endsWith('.js');
      if (script) modules.push(url);
      response.writeHead(200, {
        'Content-Type': script ? 'text/javascript' : 'text/html',
        'Cache-Control': 'max-age=600',
      });
      response.end(deployed ? current.get(name) : old[name]);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => {
        window.removed = 0;
        const unrelated = { type: 'connection', id: 'other', createdAt: 12345,
          async unregister() { window.removed++; } };
        const backgroundSync = { async getRegistrations() { return [unrelated]; } };
        Object.defineProperty(navigator, 'bluetooth', { value: { backgroundSync } });
      });
      const demo = 'http://127.0.0.1:' + server.address().port + root;
      const oldModules = () => page.evaluate(() => [Boolean(window.oldApp), Boolean(window.oldBlink)]);
      await page.goto(demo);
      expect(await oldModules()).toEqual([true, true]);
      expect(modules.map(url => url.search)).toEqual(['', '']);
      modules.length = 0;
      await page.goto(demo + '?warm');
      expect(await oldModules()).toEqual([true, true]);
      expect(modules).toHaveLength(0); // prove both old modules are cached

      deployed = true;
      await page.goto(demo + entry);
      expect(await oldModules()).toEqual([false, false]);
      expect(modules.map(url => url.pathname)).toEqual([root + 'app.js', root + 'blink.js']);
      expect(modules.map(url => url.searchParams.get('v'))).toEqual([revision, revision]);
      await expect(page.locator('#msg')).toContainText('background settings in beacio');
      await expect(page.locator('#stop-leftover')).toBeHidden();
      expect(await page.evaluate(() => window.removed)).toBe(0);
      expect(errors).toEqual([]);
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  });
}

test('loads cleanly over HTTP without a missing favicon request or console errors', async ({ page }) => {
  const root = '/beacio-sdk/';
  const files = new Map();
  for (const name of ['index.html', 'app.js', 'blink.js']) {
    files.set(name, await readFile(here('../' + name)));
  }
  const served = [];
  const missing = [];
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const name = url.pathname.slice(root.length) || 'index.html';
    if (!url.pathname.startsWith(root) || !files.has(name)) {
      missing.push(url.pathname);
      return response.writeHead(404).end();
    }
    served.push(name);
    response.writeHead(200, { 'Content-Type': name.endsWith('.js') ? 'text/javascript' : 'text/html' });
    response.end(files.get(name));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const consoleErrors = [];
    const pageErrors = [];
    const errorResponses = [];
    page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
    page.on('pageerror', error => pageErrors.push(error.message));
    page.on('response', response => {
      if (response.status() >= 400) errorResponses.push(`${response.status()} ${new URL(response.url()).pathname}`);
    });
    const demo = 'http://127.0.0.1:' + server.address().port + root;
    await page.goto(demo, { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { name: 'Blink an LED' })).toBeVisible();
    expect([...new Set(served)].sort()).toEqual(['app.js', 'blink.js', 'index.html']);
    expect({ missing, errorResponses, consoleErrors, pageErrors }).toEqual({
      missing: [],
      errorResponses: [],
      consoleErrors: [],
      pageErrors: [],
    });
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
