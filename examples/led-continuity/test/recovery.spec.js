// Simulated companion delays, site activation and changes made from another tab.
import { test, expect } from '@playwright/test';
import { serveDemo } from './fixture.js';

test.beforeEach(async ({ page }) => {
  await serveDemo(page);
  await page.goto('https://led.test/');
});

const click = page => page.locator('#go').click();
const alert = page => page.getByRole('alert');
const message = page => page.locator('#msg');
const order = page => page.evaluate(() => window.__ble.order);
const saved = page => page.evaluate(() => JSON.parse(localStorage.getItem(localStorage.key(0))));
const stop = page => page.getByRole('button', { name: 'Stop' }).click();
const refresh = page => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
const connect = async page => {
  await click(page);
  await expect(page.locator('#go')).toHaveText('Start blinking');
};
const register = async page => {
  await connect(page);
  await page.locator('#bg-input').check();
  await click(page);
  await expect(page.locator('#app')).toHaveAttribute('data-state', 'background');
};
const reopen = async (page, flag) => {
  await page.evaluate(key => sessionStorage.setItem(key, '1'), flag);
  await page.reload();
};

test('a saved program blocks a foreground timer while both status requests are pending', async ({ page }) => {
  await register(page);
  await reopen(page, 'holdListings');
  await page.waitForFunction(() => window.__ble.lookups.length === 1);
  await connect(page);
  await page.waitForFunction(() => window.__ble.lookups.length === 2);
  await click(page);
  await page.evaluate(() => {
    sessionStorage.removeItem('holdListings');
    for (const resolve of window.__ble.lookups) resolve([window.__ble.registration]);
  });
  await expect(alert(page)).toBeVisible();
  await page.waitForTimeout(2100); // a foreground tick would have written ON by now
  expect(await order(page)).toEqual([]);
  await stop(page);
  await expect(alert(page)).toBeHidden();
  expect(await order(page)).toEqual(['unregister']);
});

test('a saved program blocks foreground Start until the late extension can handle Stop', async ({ page }) => {
  await register(page);
  await reopen(page, 'noPrograms');
  await connect(page);
  await click(page);
  await page.evaluate(() => {
    window.beacioIOS = { backgroundSync: window.__ble.backgroundSync };
    window.dispatchEvent(new Event('beacio:extension:ready'));
  });
  await expect(alert(page)).toBeVisible();
  await stop(page);
  await expect(alert(page)).toBeHidden();
  expect(await order(page)).toEqual(['unregister']);
});

test('an older empty status reply cannot discard a saved registration after a fresh review', async ({ page }) => {
  await register(page);
  const original = await saved(page);
  await reopen(page, 'holdListings');
  await page.waitForFunction(() => window.__ble.lookups.length === 1);
  await page.evaluate(() => sessionStorage.removeItem('holdListings'));
  await refresh(page);
  await expect(alert(page)).toBeVisible();
  await page.evaluate(() => window.__ble.lookups[0]([]));
  expect(await saved(page)).toEqual(original);
  await stop(page);
  await expect(alert(page)).toBeHidden();
  expect(await order(page)).toEqual(['unregister']);
});

test('a dormant site gives activation instructions only when a program needs recovery', async ({ page }) => {
  await reopen(page, 'dormant');
  await page.waitForFunction(() => window.__ble.dormant);
  await expect(message(page)).toBeEmpty();
  await page.evaluate(() => sessionStorage.removeItem('dormant'));
  await register(page);
  await reopen(page, 'dormant');
  await expect(message(page)).toContainText('Page Menu → beacio → Enable Web Bluetooth');
  await stop(page);
  await expect(page.locator('#stop-leftover')).toBeEnabled();
  await expect(message(page)).toContainText('Page Menu → beacio → Enable Web Bluetooth');
  expect(await order(page)).toEqual([]);
  await page.evaluate(() => sessionStorage.removeItem('dormant'));
  await stop(page);
  await expect(alert(page)).toBeHidden();
  expect(await order(page)).toEqual(['unregister']);
});

for (const action of ['Stop', 'return']) {
  test('drops stale controls after another tab removes both registration and record on ' + action, async ({ page }) => {
    await register(page);
    await page.evaluate(() => {
      localStorage.removeItem(localStorage.key(0));
      window.__ble.registered = false;
    });
    if (action === 'Stop') await stop(page);
    else await refresh(page);
    await expect(page.locator('#go')).toHaveText('Start blinking');
    await expect(page.locator('#fg-input')).toBeChecked();
    await expect(message(page)).toContainText('no longer listed');
    expect(await order(page)).toEqual(['register']);
  });
}

// beacio refuses the request with a NotSupportedError and its activation guidance: after its
// sentence that the app is not running, or alone below iOS 26. That says what to do, so the page
// adds no hint to it. The same guidance as a NetworkError is a relayed request whose reply timed
// out, which may have stored the registration: it keeps the hint. The texts are beacio's own.
const GUIDANCE = 'Background sync activation required. Open beacio with Live Activities enabled, ' +
  'then return to this website within 10 minutes. Background preparation requires iOS 26 or later.';
const refusals = [
  { why: 'its app is not running', name: 'NotSupportedError', hint: false,
    message: 'Background sync registration requires the Beacio app to be running in the background. ' + GUIDANCE },
  { why: 'the phone runs below iOS 26', name: 'NotSupportedError', hint: false, message: GUIDANCE },
  { why: 'a relayed request timed out', name: 'NetworkError', hint: true, message: GUIDANCE },
  { why: 'another NotSupportedError', name: 'NotSupportedError', hint: true, message: 'Not supported here.' },
  { why: 'an InvalidStateError', name: 'InvalidStateError', hint: true, message: 'Try again later.' },
];
for (const { why, name, message: text, hint } of refusals) {
  test('a refused background request when ' + why + (hint ? ' keeps' : ' drops') + ' the settings hint', async ({ page }) => {
    await connect(page);
    await page.evaluate(([refusedAs, said]) => {
      window.__ble.backgroundSync.requestBackgroundConnection = async () => { throw new DOMException(said, refusedAs); };
    }, [name, text]);
    await page.locator('#bg-input').check();
    await click(page);
    await expect(page.locator('#go')).toHaveText('Start blinking');
    if (hint) await expect(message(page)).toHaveText(text + ' Check this site’s background settings in beacio.');
    else await expect(message(page)).toHaveText(text);
    // Back from beacio, with this visit's listing still pending: only an uncertain refusal warns.
    await page.evaluate(() => sessionStorage.setItem('holdListings', '1'));
    await refresh(page);
    await page.waitForFunction(() => window.__ble.lookups.length === 1);
    if (hint) await expect(message(page)).toContainText('background settings in beacio');
    else await expect(message(page)).toBeEmpty();
    expect(await order(page)).toEqual([]);
  });
}

test('a missing record alone never authorizes removal', async ({ page }) => {
  await register(page);
  await page.evaluate(() => localStorage.removeItem(localStorage.key(0)));
  await stop(page);
  await expect(message(page)).toContainText('background settings in beacio');
  expect(await order(page)).toEqual(['register']);
});

for (const situation of ['old demo', 'lost registration reply']) {
  test('foreground Stop keeps the warning about a background connection from ' + situation, async ({ page }) => {
    if (situation === 'old demo') {
      await page.evaluate(() => { window.__ble.registered = true; });
      await connect(page);
    } else {
      await connect(page);
      await page.evaluate(() => {
        const sync = window.__ble.backgroundSync;
        const register = sync.requestBackgroundConnection;
        sync.requestBackgroundConnection = async options => {
          await register(options);
          throw new Error('Reply lost');
        };
      });
      await page.locator('#bg-input').check();
      await click(page);
      await page.locator('#fg-input').check();
    }
    await expect(message(page)).toContainText('background settings in beacio');
    await click(page);
    await expect(message(page)).toContainText('background settings in beacio');
    await stop(page);
    await expect(page.locator('#go')).toHaveText('Start blinking');
    await expect(message(page)).toContainText('Foreground stopped');
    await expect(message(page)).toContainText('background settings in beacio');
    expect(await page.evaluate(() => window.__ble.registered)).toBe(true);
    expect(await order(page)).not.toContain('unregister');
  });
}

test('a late listing after foreground Start still warns on Stop about an older program', async ({ page }) => {
  await page.evaluate(() => { window.__ble.registered = true; });
  await reopen(page, 'holdListings');
  await connect(page);
  await click(page);
  await expect(page.locator('#app')).toHaveAttribute('data-state', 'foreground');
  await page.evaluate(() => {
    sessionStorage.removeItem('holdListings');
    for (const resolve of window.__ble.lookups) resolve([window.__ble.registration]);
  });
  await expect(message(page)).toContainText('background settings in beacio');
  await stop(page);
  await expect(message(page)).toContainText('Foreground stopped');
  await expect(message(page)).toContainText('background settings in beacio');
  expect(await order(page)).toEqual(['write:0']);
  expect(await page.evaluate(() => window.__ble.registered)).toBe(true);
});

test('other activation failures never claim the user disabled Web Bluetooth', async ({ page }) => {
  await register(page);
  await page.evaluate(() => {
    window.__ble.backgroundSync.getRegistrations = async () => {
      const error = new DOMException('Beacio activation timed out', 'NotFoundError');
      error[Symbol.for('beacio.conditionCode')] = 'EXTENSION_NOT_ENABLED';
      throw error;
    };
  });
  await stop(page);
  await expect(message(page)).toContainText('Could not check');
  await expect(message(page)).not.toContainText('Enable Web Bluetooth');
  expect(await order(page)).toEqual(['register']);
});

for (const programs of [true, false]) {
  test('blocked storage keeps foreground available, background API=' + programs, async ({ page }) => {
    await page.evaluate(available => {
      Object.defineProperty(window, 'localStorage', {
        get() { throw new DOMException('Blocking all cookies', 'SecurityError'); },
      });
      if (!available) delete navigator.bluetooth.backgroundSync;
    }, programs);
    await connect(page);
    if (programs) {
      await page.locator('#bg-input').check();
      await click(page);
      await expect(message(page)).toContainText('Cannot save');
      expect(await order(page)).toEqual([]);
      await page.locator('#fg-input').check();
    } else await expect(page.locator('#bg-input')).toBeDisabled();
    await click(page);
    await expect(page.locator('#app')).toHaveAttribute('data-state', 'foreground');
    await stop(page);
    await expect(page.locator('#go')).toHaveText('Start blinking');
    if (programs) await expect(message(page)).toContainText('background settings in beacio');
    else await expect(message(page)).toBeEmpty();
    expect(await order(page)).toEqual(['write:0']);
  });
}

test('malformed local data cannot silently bypass a saved program', async ({ page }) => {
  await register(page);
  await page.evaluate(() => localStorage.setItem(localStorage.key(0), '{'));
  await page.reload();
  await connect(page);
  await click(page);
  await expect(page.locator('#go')).toHaveText('Start blinking');
  await expect(message(page)).toContainText('background settings in beacio');
  expect(await order(page)).toEqual([]);
});

test('a failed foreground write keeps the alert for an older background program', async ({ page }) => {
  await page.evaluate(() => {
    window.__ble.registered = true;
    window.__ble.characteristic.writeValue = async () => { throw new Error('Write rejected.'); };
  });
  await connect(page);
  await expect(message(page)).toContainText('background settings in beacio');
  await click(page);
  await expect(message(page)).toContainText('Write rejected.');
  await expect(message(page)).toContainText('background settings in beacio');
  expect(await page.evaluate(() => window.__ble.registered)).toBe(true);
});
