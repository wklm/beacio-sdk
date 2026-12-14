/**
 * @beacio/core makes no background request. The keyed event report
 * (`reportEvent` to /v1/events) and the key check (`validateApiKey` to /v1/config)
 * are deleted with the server routes they called, so a detect flow makes no
 * request: not to a beacio host, not anywhere. What can reach beacio is a
 * navigation the visitor taps, which these runs neither make nor could see: the
 * install button opens the setup page (beacio's by default, or the site's own
 * `startOnboardingUrl` or `appStoreUrl`) with `operatorName` and `return` (the
 * page's address) added to the query, or the App Store with no added query; the
 * sheet's two help links open the site's `setupUrl`, else the install button's
 * destination, with no added query; and the return link
 * `link.beacio.com/return?url=<the page's address>`. The static fence is the
 * lint rule beacio-sdk-network/no-network-call (eslint/guard-rules/
 * sdk-network-silence.mjs), which refuses the request APIs in core's and react's
 * sources. These runs pin the two flows the report used to ride, each with a
 * JS caller that still passes the removed `key` (a widened object the compiler
 * cannot reject, see init-options.types.test.ts): a keyless run could not fail
 * against the deleted code either, since its report returned early without a key.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as detect from '../../src/detect/detect';
import { initBeacio, removeInstallBanner } from '../../src/detect/index';
import type { BeacioOptions } from '../../src/detect/index';

const IOS_SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) ' +
  'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

/** navigator's own userAgent before the override (undefined: jsdom's prototype getter answers). */
let ownUserAgent: PropertyDescriptor | undefined;

/** iPhone Safari with the extension's marker set, so initBeacio takes the active path at once. */
function pretendActiveIOSSafari(): void {
  ownUserAgent = Object.getOwnPropertyDescriptor(navigator, 'userAgent');
  Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => IOS_SAFARI_UA });
  document.documentElement.dataset.beacioExtension = 'true';
}

/** Puts navigator's userAgent back as it was before pretendActiveIOSSafari. */
function restoreUserAgent(): void {
  if (ownUserAgent) {Object.defineProperty(navigator, 'userAgent', ownUserAgent);}
  else {Reflect.deleteProperty(navigator, 'userAgent');}
}

/** Records every fetch and sendBeacon call; restore() puts the originals back. */
function spyEgress(): { urls: Array<string>; restore: () => void } {
  const urls: Array<string> = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = vi.fn((input: unknown) => {
    urls.push(String(input));
    return Promise.resolve(new Response('{}', { status: 200 }));
  });
  const realSendBeacon = (navigator as Navigator & { sendBeacon?: unknown }).sendBeacon;
  Object.defineProperty(navigator, 'sendBeacon', {
    configurable: true,
    writable: true,
    value: vi.fn((url: unknown) => {
      urls.push(String(url));
      return true;
    }),
  });
  return {
    urls,
    restore: () => {
      globalThis.fetch = realFetch;
      Object.defineProperty(navigator, 'sendBeacon', { configurable: true, writable: true, value: realSendBeacon });
    },
  };
}

describe('initBeacio makes no network request', () => {
  let egress: ReturnType<typeof spyEgress>;

  beforeEach(() => {
    pretendActiveIOSSafari();
    egress = spyEgress();
  });

  afterEach(() => {
    egress.restore();
    restoreUserAgent();
    vi.restoreAllMocks();
    removeInstallBanner();
    document.body.innerHTML = '';
    delete document.documentElement.dataset.beacioExtension;
  });

  /** initBeacio with a widened object that still carries `key`, then a beat for a late fetch. */
  async function runWithLegacyKey(rest: BeacioOptions): Promise<void> {
    const legacy = { ...rest, key: 'acme-key' };
    const options: BeacioOptions = legacy;
    await initBeacio(options);
    // The report ran in a fire-and-forget fetch: give a late one time to land.
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }

  it('sends nothing on the active path, where extension_active was reported', async () => {
    await runWithLegacyKey({ banner: false });
    expect(egress.urls).toEqual([]);
  });

  it('sends nothing on the not-installed path with the default banner, where detect and install_prompted were reported', async () => {
    delete document.documentElement.dataset.beacioExtension;
    vi.spyOn(detect, 'getExtensionInstallState').mockResolvedValue('not-installed');
    await runWithLegacyKey({ operatorName: 'Acme' });
    // The default banner did render: this is the path that prompted the install.
    expect(document.body.innerHTML).not.toBe('');
    expect(egress.urls).toEqual([]);
  });
});
