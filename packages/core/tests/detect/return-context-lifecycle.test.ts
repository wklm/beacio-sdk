/**
 * P8r: the lifetime of `beacio_return` in @beacio/core/detect, the same rule as the
 * hosted script (src/cdn/beacio-return-context-*.test.ts):
 *
 *   written : saveReturnContext() (the install start); a second start overwrites it;
 *   kept    : while initBeacio() finds the extension not installed, or installed but DORMANT
 *             (its install marker is on the page, it never becomes active here);
 *   removed : when initBeacio() finds it active at start, or when it becomes active later on the
 *             same page (the extension's ready event).
 *
 * No persistent-storage request (navigator.storage.persist()) is ever made; a storage that throws
 * is tolerated. The install state comes from a stubbed detect module, so no injection poll runs.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The persisted key, spelled out — never imported, so a rename REDs here. */
const RETURN_KEY = 'beacio_return';
const READY_EVENT = 'beacio:extension:ready';

const installState = vi.fn<() => Promise<string>>();
vi.mock('../../src/detect/detect', () => ({
  isIOSSafari: () => true,
  isIOSHomeScreenWebApp: () => false,
  getExtensionInstallState: () => installState(),
  isExtensionInstalled: async () => true,
}));

const persistCalls: Array<unknown> = [];

function stored(): { url?: unknown; returnLink?: unknown } | null {
  const raw = localStorage.getItem(RETURN_KEY);
  return raw === null ? null : (JSON.parse(raw) as { url?: unknown });
}

const SAVED = JSON.stringify({ url: 'https://acme.example/page', returnLink: 'x', timestamp: 1 });

async function run(state: string): Promise<void> {
  installState.mockResolvedValue(state);
  const { initBeacio } = await import('../../src/detect/index');
  await initBeacio({ banner: false });
}

beforeEach(() => {
  vi.resetModules();
  // An earlier arm's one-time ready listener (its own module instance) would otherwise answer
  // this arm's ready event: fire it once now, so those listeners remove themselves.
  window.dispatchEvent(new Event(READY_EVENT));
  localStorage.clear();
  persistCalls.length = 0;
  Object.defineProperty(navigator, 'storage', {
    configurable: true,
    value: { persist: async () => (persistCalls.push(1), true), persisted: async () => false },
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('beacio_return in @beacio/core: written, kept, removed', () => {
  it('saveReturnContext() writes the record and never asks for persistent storage', async () => {
    history.replaceState(null, '', '/first?a=1');
    const { saveReturnContext } = await import('../../src/detect/install-state');
    await saveReturnContext();
    expect(stored()).toMatchObject({ url: `${location.origin}/first?a=1` });
    expect(stored()?.returnLink).toEqual(expect.stringContaining('link.beacio.com/return'));

    history.replaceState(null, '', '/second');
    await saveReturnContext();
    expect(stored()).toMatchObject({ url: `${location.origin}/second` });
    expect(persistCalls).toEqual([]);
  });

  it('stays when the extension is not installed', async () => {
    localStorage.setItem(RETURN_KEY, SAVED);
    await run('not-installed');
    expect(localStorage.getItem(RETURN_KEY)).toBe(SAVED);
  });

  it('dormant (installed, never active on this website): stays', async () => {
    localStorage.setItem(RETURN_KEY, SAVED);
    await run('installed-inactive');
    expect(localStorage.getItem(RETURN_KEY)).toBe(SAVED);
  });

  it('is removed when the extension is active at start', async () => {
    localStorage.setItem(RETURN_KEY, SAVED);
    await run('active');
    expect(localStorage.getItem(RETURN_KEY)).toBeNull();
  });

  it('is removed when the extension becomes active later on the same page', async () => {
    localStorage.setItem(RETURN_KEY, SAVED);
    await run('installed-inactive');
    expect(localStorage.getItem(RETURN_KEY)).toBe(SAVED);
    window.dispatchEvent(new Event(READY_EVENT));
    expect(localStorage.getItem(RETURN_KEY)).toBeNull();
  });

  it('a storage that throws on the removal is tolerated: initBeacio resolves, the ready event reports no error', async () => {
    localStorage.setItem(RETURN_KEY, SAVED);
    const real = Storage.prototype.removeItem;
    const removed: Array<string> = [];
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      removed.push(key);
      if (key === RETURN_KEY) {throw new DOMException('denied', 'SecurityError');}
      real.call(this, key);
    });
    await expect(run('active')).resolves.toBeUndefined();
    // Only this key's removals count: a non-active path may remove a key of its own.
    const removals = (): number => removed.filter((key) => key === RETURN_KEY).length;
    expect(removals()).toBe(1);

    // The ready-event path: a listener that threw would reach the page as an `error` event.
    const errors: Array<unknown> = [];
    const onError = (event: ErrorEvent): void => {
      errors.push(event.error);
    };
    window.addEventListener('error', onError);
    try {
      await run('installed-inactive');
      window.dispatchEvent(new Event(READY_EVENT));
    } finally {
      window.removeEventListener('error', onError);
    }
    expect(removals()).toBe(2);
    expect(errors).toEqual([]);
    expect(localStorage.getItem(RETURN_KEY)).toBe(SAVED);
  });
});
