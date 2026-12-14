// @vitest-environment-options {"url":"https://beacio.com/try?demoDebug=1"}
import { afterEach, describe, detect, expect, it, isIOSDevice, isIOSHomeScreenWebApp, IOS_SAFARI_TAB_UA, IPADOS_DESKTOP_UA, DESKTOP_CHROME_UA, fakeNavigator, fakeWindow, IPHONE, buildOpenInSafariUrl } from './__testsupport__/home-screen-web-app.fixtures';

describe('isIOSHomeScreenWebApp — the standalone Home Screen dead end', () => {
  it('iOS + navigator.standalone === true → true (the classic WebKit signal)', () => {
    const nav = fakeNavigator({
      ...IPHONE,
      standalone: true
    });
    expect(isIOSHomeScreenWebApp(nav, fakeWindow('no-matchmedia'))).toBe(true);
  });
  it('iOS + (display-mode: standalone) matches → true (no navigator.standalone needed)', () => {
    const nav = fakeNavigator({
      ...IPHONE,
      standalone: 'absent'
    });
    expect(isIOSHomeScreenWebApp(nav, fakeWindow('standalone'))).toBe(true);
  });
  it('a normal iOS Safari TAB → false (neither signal fires)', () => {
    const nav = fakeNavigator({
      userAgent: IOS_SAFARI_TAB_UA,
      platform: 'iPhone',
      maxTouchPoints: 5,
      standalone: false
    });
    expect(isIOSDevice(nav)).toBe(true);
    expect(isIOSHomeScreenWebApp(nav, fakeWindow('browser'))).toBe(false);
  });
  it('non-iOS + standalone → false (a desktop PWA is NOT this dead end)', () => {
    const nav = fakeNavigator({
      userAgent: DESKTOP_CHROME_UA,
      platform: 'MacIntel',
      maxTouchPoints: 0,
      standalone: true
    });
    expect(isIOSDevice(nav)).toBe(false);
    expect(isIOSHomeScreenWebApp(nav, fakeWindow('standalone'))).toBe(false);
  });
  it('iPadOS (desktop "Macintosh" UA + touch points) + standalone → true', () => {
    const nav = fakeNavigator({
      userAgent: IPADOS_DESKTOP_UA,
      platform: 'MacIntel',
      maxTouchPoints: 5,
      standalone: 'absent'
    });
    expect(isIOSDevice(nav)).toBe(true);
    expect(isIOSHomeScreenWebApp(nav, fakeWindow('standalone'))).toBe(true);
  });
});

/**
 * P6: iPadOS Safari browses "desktop-class" by default, so its UA is the
 * Mac Safari UA byte for byte. Only `platform` + `maxTouchPoints` tell the two
 * apart. iPad and Mac sit side by side in this table, so a regression in either
 * direction fails a row: iPad read as a Mac, or a Mac read as an iPad.
 *
 * The `maxTouchPoints: 1` row pins main's contract (`> 1`): not an iOS device.
 * A draft change classifies a Mac only at 0 touch points and sends 1 to
 * `'other'`; it will add the Mac-verdict column to these same rows.
 */
const MAC_SAFARI_26_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ' + 'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';
const IPAD_MOBILE_SAFARI_26_UA = 'Mozilla/5.0 (iPad; CPU OS 18_6 like Mac OS X) ' + 'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const IPHONE_SAFARI_26_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) ' + 'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const IPAD_CHROME_UA = 'Mozilla/5.0 (iPad; CPU OS 18_6 like Mac OS X) ' + 'AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0.6723.90 Mobile/15E148 Safari/604.1';
const IPAD_FIREFOX_UA = 'Mozilla/5.0 (iPad; CPU OS 18_6 like Mac OS X) ' + 'AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/132.0 Mobile/15E148 Safari/605.1.15';
// Chrome's desktop mode on iPad: the Mac UA plus a CriOS token. Here the `crios`
// exclusion and the MacIntel arm meet.
const IPAD_CHROME_DESKTOP_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ' + 'AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0.6723.90 Version/26.0 Safari/605.1.15';
const WINDOWS_CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) ' + 'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

interface DeviceRow {
  readonly label: string;
  readonly userAgent: string;
  readonly platform: string;
  readonly maxTouchPoints: number;
  readonly iosDevice: boolean;
  readonly iosSafari: boolean;
}
const DEVICE_ROWS: ReadonlyArray<DeviceRow> = [
  { label: 'iPad desktop-class Safari (Mac UA, MacIntel, 5 touch points)', userAgent: MAC_SAFARI_26_UA, platform: 'MacIntel', maxTouchPoints: 5, iosDevice: true, iosSafari: true },
  { label: 'Mac Safari (same UA, MacIntel, 0 touch points)', userAgent: MAC_SAFARI_26_UA, platform: 'MacIntel', maxTouchPoints: 0, iosDevice: false, iosSafari: false },
  { label: 'edge: MacIntel with exactly 1 touch point (main: not iOS; a later change adds the Mac verdict)', userAgent: MAC_SAFARI_26_UA, platform: 'MacIntel', maxTouchPoints: 1, iosDevice: false, iosSafari: false },
  { label: 'iPad mobile-UA Safari (iPad; CPU OS)', userAgent: IPAD_MOBILE_SAFARI_26_UA, platform: 'iPad', maxTouchPoints: 5, iosDevice: true, iosSafari: true },
  { label: 'iPhone Safari', userAgent: IPHONE_SAFARI_26_UA, platform: 'iPhone', maxTouchPoints: 5, iosDevice: true, iosSafari: true },
  { label: 'Chrome on iPad (CriOS token)', userAgent: IPAD_CHROME_UA, platform: 'iPad', maxTouchPoints: 5, iosDevice: true, iosSafari: false },
  { label: 'Chrome on iPad, desktop mode (Mac UA + CriOS, MacIntel, 5 touch points)', userAgent: IPAD_CHROME_DESKTOP_UA, platform: 'MacIntel', maxTouchPoints: 5, iosDevice: true, iosSafari: false },
  // Firefox's DEFAULT on iPad is desktop mode, which sends the Mac Safari UA with no
  // FxiOS token: that is the desktop-class Safari row above, and reads as Safari.
  // Only "Request Mobile Site" sends the FxiOS token this row pins.
  { label: 'Firefox on iPad, Request Mobile Site (FxiOS token)', userAgent: IPAD_FIREFOX_UA, platform: 'iPad', maxTouchPoints: 5, iosDevice: true, iosSafari: false },
  { label: 'Windows touch laptop, Chrome (Win32, 10 touch points)', userAgent: WINDOWS_CHROME_UA, platform: 'Win32', maxTouchPoints: 10, iosDevice: false, iosSafari: false }
];

describe('iPad desktop-class vs Mac — isIOSDevice / isIOSSafari side by side', () => {
  afterEach(() => {
    // Drop the own-property overrides so jsdom's own values return (its maxTouchPoints is undefined).
    for (const key of ['userAgent', 'platform', 'maxTouchPoints'] as const) {
      Reflect.deleteProperty(navigator, key);
    }
  });

  it.each(DEVICE_ROWS)('$label → isIOSDevice $iosDevice', (row) => {
    const nav = fakeNavigator({ userAgent: row.userAgent, platform: row.platform, maxTouchPoints: row.maxTouchPoints, standalone: 'absent' });
    expect(isIOSDevice(nav)).toBe(row.iosDevice);
  });

  it.each(DEVICE_ROWS)('$label → isIOSSafari() $iosSafari (global navigator)', (row) => {
    // isIOSSafari() reads the GLOBAL navigator; override it the way the
    // onboarding/home-screen suites do (configurable own properties).
    Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => row.userAgent });
    Object.defineProperty(navigator, 'platform', { configurable: true, get: () => row.platform });
    Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, get: () => row.maxTouchPoints });
    expect(detect.isIOSSafari()).toBe(row.iosSafari);
  });
});

describe('buildOpenInSafariUrl — the x-safari- escape hatch', () => {
  it('maps an https page to the x-safari-https:// form, query string intact', () => {
    expect(buildOpenInSafariUrl('https://beacio.com/try?demoDebug=1')).toBe('x-safari-https://beacio.com/try?demoDebug=1');
  });
  it('maps an http page to the x-safari-http:// form (local dev / LAN testing)', () => {
    expect(buildOpenInSafariUrl('http://localhost:8000/try')).toBe('x-safari-http://localhost:8000/try');
  });
  it('NORMALISES a parseable-but-malformed input instead of echoing it verbatim', () => {
    // `new URL()` accepts far more than WebKit's `x-safari-` handler does, and this
    // builder is a public headless-API entry point taking an arbitrary string —
    // pasting the RAW argument after the prefix would ship a broken deep link.
    expect(buildOpenInSafariUrl('https:beacio.com')).toBe('x-safari-https://beacio.com/');
    expect(buildOpenInSafariUrl('HTTPS://beacio.com/')).toBe('x-safari-https://beacio.com/');
    expect(buildOpenInSafariUrl('  https://beacio.com/try ')).toBe('x-safari-https://beacio.com/try');
  });
  it('returns the EMPTY-STRING sentinel for a non-http(s) scheme', () => {
    expect(buildOpenInSafariUrl('about:blank')).toBe('');
    expect(buildOpenInSafariUrl('file:///path/to/index.html')).toBe('');
    expect(buildOpenInSafariUrl('javascript:alert(1)')).toBe('');
  });
  it('returns the EMPTY-STRING sentinel for the off-DOM empty page URL', () => {
    expect(buildOpenInSafariUrl('')).toBe('');
    expect(buildOpenInSafariUrl('not a url')).toBe('');
  });
});

// ─── The initBeacio DOM twin ─────────────────────────────────────────────────
//
// Setup mirrors private-browsing-denied.test.ts: vi.spyOn the detect module's
// getExtensionInstallState / isIOSSafari (the same module instance index.ts's
// dynamic import resolves), then assert the RENDERED #beacio-banner. The
// standalone signal itself is NOT stubbed — the real isIOSHomeScreenWebApp runs
// against a jsdom navigator carrying the Home Screen UA + `standalone`, both
// restored in afterEach.

/** The rendered banner element, or null when none was shown. */
