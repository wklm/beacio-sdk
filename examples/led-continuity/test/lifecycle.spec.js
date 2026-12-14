// Simulated BLE. Exercise the public page through its buttons and the browser event loop.
import { test, expect } from '@playwright/test';
import { serveDemo } from './fixture.js';

test.beforeEach(async ({ page }) => {
  await serveDemo(page);
  await page.goto('https://led.test/');
});

const connect = async page => {
  await page.getByRole('button', { name: 'Connect' }).click();
  await expect(page.locator('#go')).toHaveText('Start blinking');
  await expect(page.locator('#go')).toBeEnabled();
};
const start = async page => {
  await connect(page);
  await page.getByRole('radio', { name: 'Background continuity' }).check();
  await page.locator('#go').click();
  await expect(page.locator('#app')).toHaveAttribute('data-state', 'background');
  await expect(page.locator('#go')).toHaveText('Stop');
};
const stop = page => page.getByRole('button', { name: 'Stop' }).click();
const order = page => page.evaluate(() => window.__ble.order);
const saved = page => page.evaluate(() => JSON.parse(localStorage.getItem(localStorage.key(0))));
const message = page => page.locator('#msg');
const refresh = page => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

test('hears the first notification and detaches on setup failure and disconnect', async ({ page }) => {
  await page.evaluate(() => {
    const ble = window.__ble;
    const c = ble.characteristic;
    ble.listeners = new Set();
    c.addEventListener = (name, fn) => {
      ble.listeners.add(fn);
      EventTarget.prototype.addEventListener.call(c, name, fn);
    };
    c.removeEventListener = (name, fn) => {
      ble.listeners.delete(fn);
      EventTarget.prototype.removeEventListener.call(c, name, fn);
    };
    let failed = false;
    c.startNotifications = async () => {
      if (!failed) {
        failed = true;
        throw new Error('Subscription failed');
      }
      c.value = new DataView(Uint8Array.of(1).buffer);
      c.dispatchEvent(new Event('characteristicvaluechanged'));
      c.value = new DataView(Uint8Array.of(0).buffer);
    };
  });
  const listeners = () => page.evaluate(() => window.__ble.listeners.size);
  await page.locator('#go').click();
  await expect(message(page)).toHaveText('Subscription failed');
  expect(await listeners()).toBe(0);
  await connect(page);
  await expect(page.locator('#lamp')).toHaveAccessibleName('LED on');
  expect(await listeners()).toBe(1);
  await page.evaluate(() => window.__ble.device.gatt.disconnect());
  await expect(page.locator('#go')).toHaveText('Connect');
  expect(await listeners()).toBe(0);
  await connect(page);
  expect(await listeners()).toBe(1);
  expect(await order(page)).toEqual([]);
});

test('a late read cannot overwrite a report from a new connection to the same LED', async ({ page }) => {
  await connect(page);
  await page.evaluate(() => {
    const ble = window.__ble;
    const read = ble.characteristic.readValue;
    ble.characteristic.readValue = () => {
      ble.characteristic.readValue = read;
      return new Promise(resolve => { ble.finish = () => resolve(new DataView(Uint8Array.of(1).buffer)); });
    };
  });
  await refresh(page);
  await page.evaluate(() => window.__ble.device.gatt.disconnect());
  await connect(page);
  await page.evaluate(() => window.__ble.finish());
  await expect(page.locator('#lamp')).toHaveAccessibleName('LED value unknown');
});

test('requires both background methods and a characteristic handle', async ({ page }) => {
  await page.evaluate(() => { delete window.__ble.characteristic.id; });
  await connect(page);
  await expect(page.locator('#bg-input')).toBeDisabled();
  await page.evaluate(() => {
    window.__ble.characteristic.id = 'lamp';
    delete window.__ble.backgroundSync.getRegistrations;
  });
  await refresh(page);
  await expect(page.locator('#bg-input')).toBeDisabled();
  await page.evaluate(() => {
    window.__ble.backgroundSync.getRegistrations = async () => [];
    delete window.__ble.backgroundSync.requestBackgroundConnection;
  });
  await refresh(page);
  await expect(page.locator('#bg-input')).toBeDisabled();
  await expect(page.locator('#fg-input')).toBeEnabled();
});

for (const replacement of ['same ID, later creation', 'rule', 'different type', 'duplicate']) {
  test('leaves a changed registration alone after reload • ' + replacement, async ({ page }) => {
    await start(page);
    const before = await saved(page);
    await page.goto('https://led.test/index.html');
    await expect(page.getByRole('alert')).toBeVisible();
    await page.evaluate(change => {
      const { registration, backgroundSync } = window.__ble;
      if (change === 'same ID, later creation') registration.createdAt++;
      if (change === 'rule') registration.rule = { state: 'denied', active: true };
      if (change === 'different type') registration.type = 'beacon-scan';
      if (change === 'duplicate') backgroundSync.getRegistrations = async () => [registration, registration];
    }, replacement);
    await stop(page);
    await expect(message(page)).toContainText('background settings in beacio');
    expect(await order(page)).toEqual([]);
    expect(await saved(page)).toEqual(before);
  });
}

test('rechecks after a return lookup started before the Stop tap', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    const ble = window.__ble;
    const list = ble.backgroundSync.getRegistrations;
    ble.backgroundSync.getRegistrations = () => {
      ble.backgroundSync.getRegistrations = list;
      const old = { ...ble.registration };
      ble.registration.createdAt++;
      return new Promise(resolve => { ble.finish = () => resolve([old]); });
    };
  });
  await refresh(page);
  await stop(page);
  await expect(message(page)).toContainText('background settings in beacio');
  await page.evaluate(() => window.__ble.finish());
  expect(await order(page)).toEqual(['register']);
  await expect(page.locator('#go')).toHaveText('Stop');
});

test('protects another tab’s new record during Stop', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    const { backgroundSync, registration } = window.__ble;
    backgroundSync.getRegistrations = async () => {
      const key = localStorage.key(0);
      localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)), target: 'other' }));
      return [registration];
    };
  });
  await stop(page);
  await expect(message(page)).toContainText('background settings in beacio');
  expect(await order(page)).toEqual(['register']);
  expect((await saved(page)).target).toBe('other');
});

test('retries listing, removal and verification without sending OFF early', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    const { backgroundSync, registration } = window.__ble;
    const list = backgroundSync.getRegistrations;
    const remove = registration.unregister;
    backgroundSync.getRegistrations = async () => {
      backgroundSync.getRegistrations = list;
      throw new Error('Unavailable');
    };
    registration.unregister = async () => {
      registration.unregister = async () => { registration.unregister = remove; }; // success but still listed
      throw new Error('Removal failed');
    };
  });
  for (const reason of ['Could not check', 'Removal failed', 'Removal unconfirmed']) {
    await stop(page);
    await expect(message(page)).toContainText(reason);
    expect(await order(page)).toEqual(['register']);
    expect(await saved(page)).toBeTruthy();
  }
  await stop(page);
  await expect(page.locator('#go')).toHaveText('Start blinking');
  expect(await order(page)).toEqual(['register', 'unregister', 'write:0']);
  expect(await saved(page)).toBeNull();
});

test('no OFF when removal is uncertain or the registration was already gone', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    const { backgroundSync, registration } = window.__ble;
    const remove = registration.unregister;
    const list = backgroundSync.getRegistrations;
    registration.unregister = async () => {
      await remove();
      backgroundSync.getRegistrations = async () => {
        backgroundSync.getRegistrations = list;
        throw new Error('Status unavailable');
      };
    };
  });
  await stop(page);
  await expect(message(page)).toContainText('Retry Stop');
  expect(await saved(page)).toBeTruthy();
  await stop(page);
  await expect(message(page)).toContainText('no longer listed');
  expect(await order(page)).toEqual(['register', 'unregister']);
  expect(await saved(page)).toBeNull();
});

for (const different of [true, false]) {
  test('late extension after connecting to ' + (different ? 'a different LED' : 'the same LED'), async ({ page }) => {
    await start(page);
    await page.evaluate(() => sessionStorage.setItem('noPrograms', '1'));
    await page.reload();
    if (different) await page.evaluate(() => { window.__ble.device.id = 'other-led'; });
    await connect(page);
    await page.evaluate(() => {
      window.beacioIOS = { backgroundSync: window.__ble.backgroundSync };
      window.dispatchEvent(new Event('beacio:extension:ready'));
    });
    if (different) {
      await expect(message(page)).toContainText('another LED');
      await expect(page.getByRole('alert')).toBeHidden();
      await page.locator('#bg-input').check();
      await page.locator('#go').click();
      await expect(page.locator('#go')).toBeEnabled();
      expect(await order(page)).toEqual([]);
    } else {
      await expect(page.getByRole('alert')).toBeVisible();
      await stop(page);
      await expect(page.locator('#go')).toHaveText('Start blinking');
      expect(await order(page)).toEqual(['unregister']);
    }
  });
}

test('disconnect before the Start lookup finishes cancels the request', async ({ page }) => {
  await connect(page);
  await page.evaluate(() => {
    const ble = window.__ble;
    ble.backgroundSync.getRegistrations = async () => {
      ble.device.gatt.disconnect();
      return [];
    };
  });
  await page.locator('#bg-input').check();
  await page.locator('#go').click();
  await expect(page.locator('#go')).toHaveText('Connect');
  expect(await order(page)).toEqual([]);
});

test('disconnect during Stop removes the approved program without an OFF write', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    const { device, registration } = window.__ble;
    const remove = registration.unregister;
    registration.unregister = async () => {
      device.gatt.disconnect();
      await remove();
    };
  });
  await stop(page);
  await expect(message(page)).toContainText('keeps its last state');
  expect(await order(page)).toEqual(['register', 'unregister']);
});

for (const replaced of [true, false]) {
  test('storage failure checks ownership before rollback, replacement=' + replaced, async ({ page }) => {
    await connect(page);
    await page.evaluate(replace => {
      const ble = window.__ble;
      const save = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (this === localStorage) {
          if (replace) ble.registration.createdAt++;
          throw new DOMException('Full', 'QuotaExceededError');
        }
        return save.call(this, key, value);
      };
    }, replaced);
    await page.locator('#bg-input').check();
    await page.locator('#go').click();
    if (replaced) {
      await expect(message(page)).toContainText('Retry Stop');
      await stop(page);
      await expect(message(page)).toContainText('cannot identify');
      expect(await order(page)).toEqual(['register']);
    } else {
      await expect(message(page)).toContainText('Registration removed');
      expect(await order(page)).toEqual(['register', 'unregister']);
    }
    expect(await saved(page)).toBeNull();
  });
}

test('keeps Stop available when the first status request on reload fails', async ({ page }) => {
  await start(page);
  await page.evaluate(() => sessionStorage.setItem('failListing', '1'));
  await page.reload();
  await expect(message(page)).toContainText('Retry Stop');
  await stop(page);
  await expect(message(page)).toContainText('keeps its last state');
  expect(await order(page)).toEqual(['unregister']);
});

test('rejects invalid local records and leaves other app paths alone', async ({ page }) => {
  await start(page);
  const original = await saved(page);
  await page.goto('https://led.test/alternate/index.html');
  await expect(message(page)).toContainText('background settings in beacio');
  await expect(page.getByRole('alert')).toBeHidden();
  for (const change of [{ createdAt: null }, { createdAt: 1.5 }, { target: '' }, { purpose: 'another-app' }]) {
    await page.evaluate(record => localStorage.setItem(localStorage.key(0), JSON.stringify(record)), { ...original, ...change });
    await page.goto('https://led.test/');
    await expect(message(page)).toContainText('background settings in beacio');
    await expect(page.getByRole('alert')).toBeHidden();
    expect(await order(page)).toEqual([]);
  }
});

test('returning from the back/forward cache keeps Stop and drops write approval', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
  await expect(page.getByRole('alert')).toBeVisible();
  expect(await order(page)).toEqual(['register']);
  await stop(page);
  await expect(message(page)).toContainText('keeps its last state');
  expect(await order(page)).toEqual(['register', 'unregister']);
});

for (const stage of ['getRegistrations', 'requestBackgroundConnection']) {
  test('handles Stop during ' + stage, async ({ page }) => {
    await connect(page);
    await page.evaluate(name => {
      const ble = window.__ble;
      const call = ble.backgroundSync[name];
      ble.backgroundSync[name] = (...args) => {
        ble.backgroundSync[name] = call;
        return new Promise(resolve => { ble.finish = () => resolve(call(...args)); });
      };
    }, stage);
    await page.locator('#bg-input').check();
    await page.locator('#go').click();
    await page.waitForFunction(() => window.__ble.finish);
    await stop(page);
    await expect(message(page)).toContainText('Stopping');
    await page.evaluate(() => window.__ble.finish());
    await expect(page.locator('#go')).toHaveText('Start blinking');
    expect(await order(page)).toEqual(stage === 'getRegistrations' ? [] : ['register', 'unregister', 'write:0']);
    expect(await saved(page)).toBeNull();
  });
}

test('a passive status request cannot block a foreground session', async ({ page }) => {
  await page.evaluate(() => {
    window.__ble.backgroundSync.getRegistrations = () => new Promise(() => {});
  });
  await connect(page);
  await page.locator('#go').click();
  await expect(page.locator('#app')).toHaveAttribute('data-state', 'foreground');
  await stop(page);
  await expect(page.locator('#go')).toHaveText('Start blinking');
  expect(await order(page)).toEqual(['write:0']);
});

test('another tab cannot register while the first Start is pending', async ({ context, page }) => {
  const other = await context.newPage();
  await serveDemo(other);
  await other.goto('https://led.test/');
  await connect(page);
  await connect(other);
  await page.evaluate(() => {
    const ble = window.__ble;
    ble.backgroundSync.getRegistrations = () => new Promise(resolve => { ble.finish = () => resolve([]); });
  });
  await page.locator('#bg-input').check();
  await page.locator('#go').click();
  await page.waitForFunction(() => window.__ble.finish);
  await other.locator('#bg-input').check();
  await other.locator('#go').click();
  await expect(message(other)).toContainText('Another tab');
  expect(await order(other)).toEqual([]);
  await stop(page);
  await page.evaluate(() => window.__ble.finish());
  await expect(message(page)).toContainText('Cancelled');
  expect(await order(page)).toEqual([]);
});

test('preserves a replacement saved while unregistering and sends no OFF', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    const { registration } = window.__ble;
    const remove = registration.unregister;
    registration.unregister = async () => {
      await remove();
      const key = localStorage.key(0);
      const old = JSON.parse(localStorage.getItem(key));
      localStorage.setItem(key, JSON.stringify({ ...old, target: 'another-led', createdAt: old.createdAt + 1 }));
    };
  });
  await stop(page);
  await expect(message(page)).toContainText('background settings in beacio');
  expect(await order(page)).toEqual(['register', 'unregister']);
  expect((await saved(page)).target).toBe('another-led');
});

test('a rule added during Start cannot be claimed as the demo program', async ({ page }) => {
  await connect(page);
  await page.evaluate(() => {
    const { backgroundSync } = window.__ble;
    const request = backgroundSync.requestBackgroundConnection;
    backgroundSync.requestBackgroundConnection = async options => {
      const result = await request(options);
      result.rule = { state: 'granted', active: true };
      return result;
    };
  });
  await page.locator('#bg-input').check();
  await page.locator('#go').click();
  await expect(message(page)).toContainText('background settings in beacio');
  expect(await saved(page)).toBeNull();
  expect(await order(page)).toEqual(['register']);
});
