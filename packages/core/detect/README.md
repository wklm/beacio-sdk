<p align="center">
  <a href="https://beacio.com"><img src="https://beacio.com/img/logo.png" alt="beacio" width="84" height="84"></a>
</p>

# @beacio/core/detect

Existing Web Bluetooth can work with no code changes. The SDK is optional.

Use a guided install banner only on a public route with a shareable URL. On activation the banner can save or copy the complete URL and pass it to the setup page. For a private path, query or fragment show a plain [setup link](https://beacio.com/setup) with `rel="noreferrer"` and ask the user to return manually.

Detect the beacio Safari Web Extension on iOS and guide users through install — extension state checks, an install banner, and a React provider.

Requires iOS 18.0+ Safari with the [beacio app](https://apps.apple.com/app/id6761301368) for the extension path. On browsers with native Web Bluetooth (Chrome, Edge) detection is a no-op.

## Install

```bash
npm install @beacio/core
```

## Zero-config auto mode

Import once in your browser entry file. It detects the extension and, when missing on iOS Safari, shows a guided install prompt:

```typescript
import '@beacio/core/auto';
```

## Manual detection

```typescript
import {
  getExtensionInstallState,
  isExtensionInstalled,
  isIOSSafari,
} from '@beacio/core/detect';

if (isIOSSafari()) {
  const state = await getExtensionInstallState();
  // 'not-installed' | 'installed-inactive' | 'active'

  if (state !== 'active') {
    // show your own UI, or use showInstallBanner() below
  }
}
```

## Recommended: full init

`initBeacio({ operatorName })` is the one recommended call — it runs detection, dispatches the
state events, and (unless disabled) shows the install banner, all gated to iOS Safari. Call it once
in your browser entry, guarded on the missing native API so it is a no-op where Web Bluetooth is
already present:

<!-- onboarding:recommended-banner -->
```typescript
import { initBeacio } from '@beacio/core/detect';

// Only guide install when the W3C surface is absent (iOS Safari without the extension).
if (navigator.bluetooth === undefined) {
  await initBeacio({
    operatorName: 'FitTracker', // your app name shown in the prompt
    banner: { mode: 'sheet' },  // or false to disable
    onReady: () => console.log('extension active'),
    onInstalledInactive: () => console.log('installed, needs Safari activation'),
    onNotInstalled: () => console.log('not installed'),
  });
}
```

State changes also dispatch a `beacio:statechange` `CustomEvent` on `window`.

## Lower-level primitives

The calls below are the building blocks `initBeacio` is composed from. Reach for them only when you
need to drive the banner yourself; most apps should use `initBeacio({ operatorName })` above.

### `showInstallBanner` (lower-level primitive)

```typescript
import { showInstallBanner, removeInstallBanner } from '@beacio/core/detect';

showInstallBanner({
  mode: 'sheet',              // 'sheet' (iOS bottom sheet, default) or 'banner'; the home-screen-web-app state always uses the sheet
  operatorName: 'FitTracker', // your app name shown in the prompt
  dismissDays: 14,            // suppress after dismiss
});
```

The banner's default CTA opens the guided setup flow at `https://beacio.com/setup` (install → enable the Safari extension → return to your page). Override with `startOnboardingUrl` or `appStoreUrl`.

### Headless onboarding (bring-your-own-UI, zero beacio chrome)

For integrators (e.g. a vanilla-JS + jQuery app) that render their own 100%-on-brand "Enable Bluetooth in Safari" card and want **no beacio pixels**. These primitives inject no DOM — you draw the UI, they supply state, the return link, dismissal capping, and the App Store destination. This is the **tier-3** rung of the [embedding ladder](https://beacio.com/docs-md/white-label.md).

<!-- REQ-SDK-12:headless-readme:start -->
<!-- onboarding:headless-vanilla -->
```js
// Classic <script> build — no bundler, no framework. The package root exposes the
// headless API; none of these calls add beacio chrome to the page.
import {
  getInstallState,      // 'not-installed' | 'installed-inactive' | 'active' (sync)
  observeInstallState,  // resolves 'active' when the extension's EXTENSION_READY fires
  saveReturnContext,    // save the return context + copy the page URL
  getReturnContext,     // { url, returnLink: link.beacio.com/return?url=… } for your "Return here" button
  forgetReturnContext,  // remove the saved return context once the extension is active
  isDismissed,          // true while a prior dismissal is still inside its window
  dismiss,              // suppress your card for N days (default 14)
  APP_STORE_URL,        // https://apps.apple.com/app/id6761301368 (id form; never a name slug)
} from '@beacio/core/detect';

// Only prompt on iOS Safari without the W3C surface, and not if recently dismissed.
if (navigator.bluetooth === undefined && getInstallState() !== 'active' && !isDismissed()) {
  saveReturnContext(); // so the user can hop back after enabling in Settings
  const { returnLink } = getReturnContext();

  // ——— your own markup, your own brand ———
  myRenderEnableCard({
    installUrl: APP_STORE_URL,        // your "Get the app" button
    returnUrl: returnLink,            // your "Return here" button
    onDismiss: () => dismiss(14),     // your "Not now" button
  });

  // Tear the card down the moment the extension goes active — no manual reload.
  observeInstallState().then((state) => {
    if (state === 'active') myRemoveEnableCard();
  });
}
```
<!-- REQ-SDK-12:headless-readme:end -->

Detection is the **same** logic the React `InstallationWizard` and the built-in banner use, so an integrator card and the beacio banner can never disagree about install state.

### Private Browsing, per-site "Deny" & Home Screen web app recovery

<!-- REQ-SDK-17:private-browsing-readme:start -->
Three iOS states make an installed, enabled extension look like it is *not installed* to
detection (the content script sets no markers), so `initBeacio()` would otherwise show the generic
"install the app" sheet to a user who has nothing to install. `initBeacio()` instead routes each to
a distinct recovery banner:

- **Private Browsing** — iOS Safari disables web extensions in Private Browsing (no per-extension
  opt-in), so beacio is inert even when installed. The banner shows a distinct hint —
  *"Private Browsing disables Safari extensions — open this page in a normal tab"* — instead of the
  install sheet.
- **Per-origin "Deny"** — if "Allow on Every Website" was denied on this site, the extension is inert
  here even though it is installed and enabled. When `navigator.bluetooth` is defined but
  `getAvailability()` returns `false`, the banner tells the user to allow beacio on every website
  in Safari's extension settings (the same `denied` copy block as the installed-but-blocked path)
  instead of showing the install sheet.
- **Home Screen web app** — a page opened from a Home Screen icon that was saved with "Open as Web
  App" on runs standalone, and iOS loads no Safari extensions in that window, so beacio is inert
  however it is installed and configured. The banner shows *"Open this page in Safari"* with an
  `x-safari-https://` CTA and the plain address to copy, instead of the install sheet.

The first two are **best-effort heuristics**: iOS exposes no reliable Private-Browsing API (the
Private Browsing signal is a `localStorage` write-probe that throws under a zero quota), and the
per-origin check is a `getAvailability()` probe. They can occasionally miss or over-fire, so they
are deliberately conservative — when neither fires, `initBeacio()` falls back to the generic install
guidance unchanged. Neither runs outside `initBeacio()`'s entry gate, which the Home Screen
state widened to `isIOSSafari() || isIOSHomeScreenWebApp(navigator, window)`: both marker-less
heuristics sit BELOW the Home Screen branch, which returns, so neither the Private-Browsing
write-probe nor the marker-less `denied` refinement ever runs inside a Home Screen web app. The
only per-origin `denied` probe that could fire there is the separate one on the ACTIVE-marker
path, reachable solely in the hypothetical where iOS starts loading extensions in web apps and
the content script sets its markers.

The Home Screen check is neither: it reads `navigator.standalone === true` or
`matchMedia('(display-mode: standalone)').matches` (the second signal also catches Home Screen web
apps saved from a third-party browser, which have no extensions either), and it is gated on the
iOS-device test alone — a Home Screen web app strips the `Safari/` UA token, so an `isIOSSafari()`
gate would never fire there. Being deterministic it is checked BEFORE the two heuristics, whose
recoveries do not apply in a web app (there are no tabs to move to, and the *Page Menu* does not
exist); "open this page in Safari" subsumes both. The extension's own active markers still win over
all three, so an installed, working extension is never second-guessed.
`isIOSHomeScreenWebApp(navigator, window)` and `buildOpenInSafariUrl(pageUrl)` are exported from
`@beacio/core/detect` for integrators rendering their own card, and `resolveOnboardingState()` reports
the state as `{ kind: 'home-screen-web-app', pageUrl, openInSafariUrl }`.
<!-- REQ-SDK-17:private-browsing-readme:end -->

### Safari on a Mac

`isMacSafari(navigator)` is true for Safari on a Mac: a desktop "Macintosh" user agent with no
touch points, a `Safari/` token, and no Chrome, Edge, Opera or Firefox token. iPadOS sends the same
desktop user agent but reports touch points, so it stays iOS Safari. DuckDuckGo for Mac is excluded
by its `Ddg/` token; Orion sends Safari's exact user agent and cannot be told apart. beacio's Mac
app needs macOS 26.0 or later on an Apple silicon Mac, and the user turns its extension on, and
allows it on the site, in Safari's extension settings.

`initBeacio()` and `resolveOnboardingState()` serve Safari on a Mac with the iOS Safari flow, minus
the two iOS-only dead ends (the Home Screen web app and Private Browsing): `not-installed`,
`installed-inactive`, `denied` and `ready`, with the same events and callbacks. The install link is
the same id-form App Store URL: the Mac app is a universal purchase on the same App Store record,
so the link opens the Mac App Store listing on a Mac. The banner and the error cards are the same
on every platform: each message has one wording, true on iPhone, iPad and Mac, so nothing selects
copy by platform. `isMacSafari` is public for a page that draws its own prompt.

Two limits of detection on a Mac:

- **No Safari version check.** The Mac app needs macOS 26.0 or later, but `isMacSafari` does not
  read the Safari version, and Safari freezes the macOS version in its user agent, so Safari on an
  older macOS is still classified as Mac Safari and shown the install prompt; the App Store then
  reports that the app is not compatible with that Mac.
- **No Intel check.** A page cannot tell an Intel Mac from an Apple silicon one (Safari reports
  `Intel Mac OS X` on both), so `isMacSafari` is true on both. The Mac app is built for Apple
  silicon only: the Mac App Store will not offer the build to Intel Macs.

### `BeacioProvider` (React, lower-level primitive)

The React `<BeacioProvider>` / `useBeacio()` pair ships in [`@beacio/react`](https://www.npmjs.com/package/@beacio/react) — the single unified provider. It drives the same install-detection flow (`initBeacio`) internally and also exposes the Bluetooth client, so there is one provider, not two. The install prompt is off by default: pass `installPrompt: true` (and `operatorName`) via `config` to switch it on.

```tsx
import { BeacioProvider, useBeacio } from '@beacio/react';

export default function Layout({ children }) {
  return <BeacioProvider config={{ installPrompt: true, operatorName: 'YourApp' }}>{children}</BeacioProvider>;
}

function Status() {
  const { extensionInstallState } = useBeacio();
  return <span>{extensionInstallState}</span>;
}
```

## Related packages

- [`@beacio/core`](https://www.npmjs.com/package/@beacio/core) — optional Web Bluetooth helpers
- [`@beacio/core/profiles`](https://github.com/wklm/beacio-sdk/tree/main/packages/core/src/profiles) — typed GATT profiles (heart rate, battery, …)

Docs: <https://beacio.com/docs.md> · Setup guide: <https://beacio.com/setup>

## License

MIT
