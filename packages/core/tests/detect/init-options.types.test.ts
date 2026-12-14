import { expect, expectTypeOf, it } from 'vitest';
import { APP_STORE_URL, initBeacio, resolveOnboardingState, showInstallBanner } from '../../src/detect/index';
import type { BannerOptions, BeacioOptions, OnboardingConfig } from '../../src/detect/index';
import { buildOnboardingUrl } from '../../src/detect/banner';

// The API key is gone from @beacio/core. tsc -p packages/core/tests/tsconfig.json (part of npm run
// typecheck) checks the @ts-expect-error rows below; Vitest does not type-check. tsc reports TS2578 when the
// line under a directive has no error; the code in each directive is the one tsc reports there without it.
// What these rows give: an inline `key` / `apiKey` is an excess property (TS2353) on initBeacio's options,
// showInstallBanner's options, the headless onboarding config and the App Store link builder, and an object
// that carries only `key` shares no property with BeacioOptions (TS2559). What they do not give: a widened
// object that carries `key` beside a real option still compiles (network-silence.test.ts covers it at run time).
it('has no key on initBeacio, the banner, the headless config or the link builder', () => {
  expectTypeOf<'key' extends keyof BeacioOptions ? true : false>().toEqualTypeOf<false>();
  expectTypeOf<'apiKey' extends keyof BannerOptions ? true : false>().toEqualTypeOf<false>();
  expectTypeOf<'apiKey' extends keyof OnboardingConfig ? true : false>().toEqualTypeOf<false>();

  // Not called: they would run the detect flow.
  const fixtures = () => {
    // @ts-expect-error TS2353 initBeacio takes no key
    void initBeacio({ key: 'acme-key' });
    const onlyKey = { key: 'acme-key' };
    // @ts-expect-error TS2559 an object with only a key shares no option with BeacioOptions
    void initBeacio(onlyKey);
    // @ts-expect-error TS2353 the banner takes no apiKey
    showInstallBanner({ apiKey: 'acme-key' });
    // @ts-expect-error TS2353 the headless onboarding config takes no apiKey
    void resolveOnboardingState({ operatorName: 'Acme', apiKey: 'acme-key' });
    // @ts-expect-error TS2353 the App Store link carries no campaign token
    void buildOnboardingUrl(APP_STORE_URL, { apiKey: 'acme-key' });
  };
  expect(typeof fixtures).toBe('function');
});
