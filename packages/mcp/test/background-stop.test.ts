import { describe, expect, it, vi } from 'vitest';
import { runIOSExtrasGuide } from '../src/tools/ios-extras-guide.js';
import { central, open } from './support/generated-pages.js';

function handle(createdAt = 1_800_000_000_000) {
  return { id: 'shared-slot', type: 'connection', createdAt, unregister: vi.fn() };
}

async function fixture() {
  const { bluetooth } = central();
  const original = handle();
  const storage = new Map<string, string>();
  const backgroundSync = {
    getRegistrations: vi.fn<() => Promise<Array<typeof original>>>(async () => []),
    requestBackgroundConnection: vi.fn(async () => original),
  };
  const html = runIOSExtrasGuide({ api: 'backgroundSync' }).example;
  const load = () => open(html, bluetooth, { backgroundSync }, storage);
  const page = load();
  await page.fields.start.onclick();
  await page.fields.enable.onclick();
  const [key] = storage.keys();
  const saved = () => JSON.parse(storage.get(key) ?? 'null') as Record<string, unknown> | null;
  return { page, load, original, storage, key, saved, list: backgroundSync.getRegistrations };
}

describe('Stop on the site’s shared background connection', () => {
  it.each(['open', 'reopened'])('refuses another device with the same id in an %s tab', async state => {
    const { page, load, original, list, saved } = await fixture();
    const replacement = handle(original.createdAt + 1);
    list.mockResolvedValue([replacement]);
    const { fields } = state === 'open' ? page : load();
    await fields.disable.onclick();
    expect(original.unregister).not.toHaveBeenCalled();
    expect(replacement.unregister).not.toHaveBeenCalled();
    expect(fields.result.textContent).toMatch(/background settings in beacio/);
    expect(saved()?.createdAt).toBe(original.createdAt);
  });

  it.each([true, false])('defers to beacio if a rule appeared on return, active=%s', async active => {
    const { page, original, list, saved } = await fixture();
    const replacement = { ...handle(), rule: { state: 'denied', active } };
    list.mockResolvedValue([replacement]);
    page.document.emit('visibilitychange');
    await vi.waitFor(() => expect(page.fields.result.textContent).toMatch(/background settings in beacio/));
    await page.fields.disable.onclick();
    expect(original.unregister).not.toHaveBeenCalled();
    expect(replacement.unregister).not.toHaveBeenCalled();
    expect(saved()?.createdAt).toBe(original.createdAt);
  });

  it.each([undefined, null, 0, '1800000000000', 1_800_000_000_000.5])('does not trust stored creation time %s', async createdAt => {
    const { load, original, list, saved, storage, key } = await fixture();
    storage.set(key, JSON.stringify({ ...saved(), createdAt }));
    list.mockResolvedValue([original]);
    const { fields } = load();
    await fields.disable.onclick();
    expect(original.unregister).not.toHaveBeenCalled();
    expect(fields.result.textContent).toMatch(/background settings in beacio/);
  });

  it('retries a failed listing without relying on the cached handle', async () => {
    const { page, original, list, storage } = await fixture();
    const current = handle();
    list.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([current]);
    await page.fields.disable.onclick();
    expect(original.unregister).not.toHaveBeenCalled();
    expect(page.fields.result.textContent).toContain('retry Stop');
    expect(storage.size).toBe(1);
    await page.fields.disable.onclick();
    expect(current.unregister).toHaveBeenCalledOnce();
    expect(storage.size).toBe(0);
    expect(page.fields.result.textContent).toMatch(/stopped.*rule/);
  });

  it('discards a listing begun before the Stop tap', async () => {
    const { page, original, list } = await fixture();
    const replacement = handle(original.createdAt + 1);
    let finish!: () => void;
    const pending = new Promise<Array<typeof original>>(resolve => { finish = () => resolve([original]); });
    list.mockReturnValueOnce(pending).mockResolvedValue([replacement]);
    page.document.emit('visibilitychange');
    await page.fields.disable.onclick();
    finish();
    await vi.waitFor(() => expect(page.fields.result.textContent).toMatch(/background settings in beacio/));
    expect(original.unregister).not.toHaveBeenCalled();
    expect(replacement.unregister).not.toHaveBeenCalled();
  });

  it('preserves a newer record from a second tab during unregister', async () => {
    const { page, original, list, saved, storage, key } = await fixture();
    const replacement = { ...saved(), target: 'other', createdAt: original.createdAt + 1 };
    list.mockResolvedValueOnce([original]);
    original.unregister.mockImplementationOnce(() => storage.set(key, JSON.stringify(replacement)));
    await page.fields.disable.onclick();
    expect(original.unregister).toHaveBeenCalledOnce();
    expect(saved()).toEqual(replacement);
  });

  it('checks again when another tab replaces the local record during the lookup', async () => {
    const { page, original, list, saved, storage, key } = await fixture();
    const replacement = { ...saved(), target: 'other', createdAt: original.createdAt + 1 };
    list.mockImplementationOnce(async () => {
      storage.set(key, JSON.stringify(replacement));
      return [original];
    });
    await page.fields.disable.onclick();
    expect(original.unregister).not.toHaveBeenCalled();
    expect(saved()).toEqual(replacement);
  });

  it.each(['pending Stop', 'storage failure'])('rechecks ownership before cleanup during %s', async mode => {
    const { bluetooth } = central();
    const original = handle();
    const replacement = handle(original.createdAt + 1);
    const backgroundSync = {
      getRegistrations: vi.fn(async () => [replacement]).mockResolvedValueOnce([]),
      requestBackgroundConnection: vi.fn(async () => {
        if (mode === 'pending Stop') {await fields.disable.onclick();}
        return original;
      }),
    };
    const { fields, localStorage } = open(runIOSExtrasGuide({ api: 'backgroundSync' }).example, bluetooth, { backgroundSync });
    if (mode === 'storage failure') {vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('full'); });}
    await fields.start.onclick();
    await fields.enable.onclick();
    expect(backgroundSync.getRegistrations).toHaveBeenCalledTimes(2);
    expect(fields.result.textContent).toMatch(/background settings in beacio/);
    expect(original.unregister).not.toHaveBeenCalled();
    expect(replacement.unregister).not.toHaveBeenCalled();
  });

  it('refuses to take over a rule that appeared while registering', async () => {
    const { bluetooth } = central();
    const withRule = { ...handle(), rule: { state: 'granted', active: true } };
    const backgroundSync = {
      getRegistrations: vi.fn(async () => [withRule]).mockResolvedValueOnce([]),
      requestBackgroundConnection: vi.fn(async () => withRule),
    };
    const storage = new Map<string, string>();
    const { fields } = open(runIOSExtrasGuide({ api: 'backgroundSync' }).example, bluetooth, { backgroundSync }, storage);
    await fields.start.onclick();
    await fields.enable.onclick();
    expect(storage.size).toBe(0);
    expect(fields.result.textContent).toMatch(/background settings in beacio/);
    await fields.disable.onclick();
    expect(withRule.unregister).not.toHaveBeenCalled();
  });

  it.each(['notifications', 'beacons'] as const)('uses the unique %s id even if the two clock samples differ', async api => {
    const { bluetooth } = central();
    const original = { ...handle(), type: api === 'notifications' ? 'characteristic-notification' : 'beacon-scan' };
    const listed = { ...original, createdAt: original.createdAt + 1, unregister: vi.fn() };
    const backgroundSync = {
      getRegistrations: vi.fn<() => Promise<Array<typeof original>>>(async () => []),
      requestPermission: vi.fn(async () => 'granted'),
      registerCharacteristicNotifications: vi.fn(async () => original),
      registerBeaconScanning: vi.fn(async () => original),
    };
    const storage = new Map<string, string>();
    const load = () => open(runIOSExtrasGuide({ api }).example, bluetooth, { backgroundSync }, storage).fields;
    const fields = load();
    if (api === 'notifications') {await fields.start.onclick();}
    await fields.enable.onclick();
    backgroundSync.getRegistrations.mockResolvedValueOnce([listed]);
    Object.assign(backgroundSync, { requestPermission: undefined });
    await load().disable.onclick();
    expect(listed.unregister).toHaveBeenCalledOnce();
    expect(storage.size).toBe(0);
  });
});
