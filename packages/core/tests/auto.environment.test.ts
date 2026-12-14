import { afterEach, describe, expect, it, vi } from 'vitest';
import { BluetoothUUID } from '../src/uuid';
import { restoreNavigator, mockNavigator, importAuto, makeExtensionNavigator } from './__testsupport__/auto-fixture';
import type { TestNav, TestWindowView, TestBluetoothUUIDGlobal } from './__testsupport__/auto-fixture';

afterEach(restoreNavigator);

// §10 [SecureContext] (polyfill-installs-in-insecure-contexts): the bluetooth
// attribute only exists in secure contexts — plain-http pages must get neither
// navigator.bluetooth (not even the throwing stub) nor a patched
// navigator.permissions. BluetoothUUID is a plain global and may stay.
describe('auto polyfill secure-context gate (§10 [SecureContext])', () => {
  afterEach(() => {
    delete (window as unknown as TestWindowView).__forcedSecureContext;
    Object.defineProperty(window, 'isSecureContext', {
      value: undefined,
      writable: true,
      configurable: true,
    });
  });
  function setInsecureContext(): void {
    Object.defineProperty(window, 'isSecureContext', {
      value: false,
      writable: true,
      configurable: true,
    });
  }
  it('does not define navigator.bluetooth on insecure pages (unsupported platform)', async () => {
    setInsecureContext();
    mockNavigator({});
    await importAuto();
    expect((globalThis.navigator as unknown as TestNav).bluetooth).toBeUndefined();
  });
  it('does not patch navigator.permissions on insecure pages even with the extension present', async () => {
    setInsecureContext();
    const { nav, originalQuery } = makeExtensionNavigator([]);
    mockNavigator(nav);
    await importAuto();
    expect((globalThis.navigator as unknown as TestNav).bluetooth).toBeUndefined();
    expect(nav.permissions.query).toBe(originalQuery);
  });
  it('still exposes the BluetoothUUID global on insecure pages', async () => {
    setInsecureContext();
    delete (window as unknown as TestWindowView).BluetoothUUID;
    mockNavigator({});
    await importAuto();
    expect((window as unknown as TestWindowView).BluetoothUUID).toBeDefined();
  });
});

// §10 (api-unavailable-at-document-start): auto.ts runs a one-shot platform
// probe at import time and can lose the race against the extension's injected
// script. The throwing "unsupported" stub must upgrade deterministically when
// `beacio:extension:ready` fires instead of staying installed forever.
describe('auto polyfill late-extension upgrade (api-unavailable-at-document-start)', () => {
  it('re-binds navigator.bluetooth to the extension API on beacio:extension:ready', async () => {
    const nav: TestNav = {} as TestNav;
    mockNavigator(nav);
    await importAuto();
    // Lost the race: unsupported stub is installed.
    await expect(nav.bluetooth.getAvailability()).resolves.toBe(false);
    // Extension finishes its handshake afterwards.
    nav.beacio = {
      __beacio: true,
      requestDevice: vi.fn(async () => 'real-device'),
      getAvailability: vi.fn(async () => true),
      getDevices: vi.fn(async () => []),
    };
    window.dispatchEvent(new Event('beacio:extension:ready'));
    await expect(nav.bluetooth.getAvailability()).resolves.toBe(true);
    expect(nav.beacio.getAvailability).toHaveBeenCalled();
    // [SameObject]: the upgraded proxy is stable across accesses.
    expect(nav.bluetooth).toBe(nav.bluetooth);
  });
  it('leaves a page-installed navigator.bluetooth alone on the ready signal', async () => {
    const nav: TestNav = {} as TestNav;
    mockNavigator(nav);
    await importAuto();
    const pageOwned = { pageOwned: true };
    Object.defineProperty(nav, 'bluetooth', { value: pageOwned, configurable: true });
    nav.beacio = { __beacio: true, getAvailability: vi.fn(async () => true) };
    window.dispatchEvent(new Event('beacio:extension:ready'));
    expect(nav.bluetooth).toBe(pageOwned);
  });
});

// Native (Chrome/Edge/Android) no-op (auto.ts native early-return + BluetoothUUID
// guard). This is a blocker-class guarantee: a Chrome-shaped navigator (native
// `bluetooth`, no `__beacio`/`__beacioCDNStub` marker) detects as 'native', so
// applyPolyfill MUST leave navigator.bluetooth and its method identities strictly
// untouched — the demo fork's pitch is that beacio "changes nothing off-iOS".
// The ONE benign mutation the native path makes is exposing window.BluetoothUUID,
// and ONLY when absent (guarded by `!window.BluetoothUUID`); both the no-clobber
// guard and the absent→added behavior are pinned here so the off-iOS-safe claim is
// test-backed.
describe('auto polyfill native no-op (Chrome/Edge/Android)', () => {
  function makeNativeNavigator() {
    // vi.fn() identities captured before import so we can assert the polyfill
    // never reassigns them. Chrome-shaped: real bluetooth + permissions, and
    // crucially NO __beacioCDNStub / __beacio marker (→ detectPlatform 'native').
    const requestDevice = vi.fn();
    const getAvailability = vi.fn(async () => true);
    const getDevices = vi.fn(async () => []);
    const query = vi.fn(async (descriptor: { name?: string }) => ({ state: 'granted', name: descriptor?.name }));
    const bluetooth = { requestDevice, getAvailability, getDevices };
    const nav: Record<string, unknown> = { bluetooth, permissions: { query } };
    return { nav, bluetooth, requestDevice, query };
  }
  it('leaves navigator.bluetooth and its method identities strictly untouched', async () => {
    const { nav, bluetooth, requestDevice } = makeNativeNavigator();
    mockNavigator(nav);
    await importAuto();
    // Same object reference — not wrapped in a facade or replaced by a stub.
    expect((globalThis.navigator as unknown as TestNav).bluetooth).toBe(bluetooth);
    // Method identity unchanged (the native path must not rebind requestDevice).
    expect((globalThis.navigator as unknown as TestNav).bluetooth.requestDevice).toBe(requestDevice);
  });
  it('does NOT patch navigator.permissions.query on native', async () => {
    const { nav, query } = makeNativeNavigator();
    mockNavigator(nav);
    await importAuto();
    // permissions shim is extension-only; native keeps the browser's own query.
    expect((globalThis.navigator as unknown as TestNav).permissions.query).toBe(query);
  });
  it('does NOT clobber a pre-existing window.BluetoothUUID (native namespace preserved)', async () => {
    const sentinel = { nativeBluetoothUUID: true };
    (window as unknown as TestWindowView).BluetoothUUID = sentinel;
    const { nav } = makeNativeNavigator();
    mockNavigator(nav);
    await importAuto();
    // The `!window.BluetoothUUID` guard means Chrome's native BluetoothUUID
    // (or any pre-existing global) is left exactly as-is.
    expect((window as unknown as TestWindowView).BluetoothUUID).toBe(sentinel);
  });
  it('adds beacio BluetoothUUID on native ONLY when absent (single benign mutation)', async () => {
    delete (window as unknown as TestWindowView).BluetoothUUID;
    const { nav } = makeNativeNavigator();
    mockNavigator(nav);
    await importAuto();
    // Codifies current behavior: when the global is missing the polyfill fills
    // it in even on native. This is the lone, additive, non-clobbering mutation —
    // it never touches navigator.bluetooth itself. (Asserted by beacio's
    // BluetoothUUID contract rather than `===` because importAuto resets the
    // module registry, so the installed object is a distinct instance from this
    // file's top-level import.)
    const installed = (window as unknown as TestWindowView).BluetoothUUID as TestBluetoothUUIDGlobal;
    expect(installed).toBeDefined();
    expect(typeof installed.canonicalUUID).toBe('function');
    expect(installed.canonicalUUID(0x18_0d)).toBe(BluetoothUUID.canonicalUUID(0x18_0d));
  });
});
