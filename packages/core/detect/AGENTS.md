# Optional Safari setup guidance

Install `@beacio/core` for its `@beacio/core/detect` subpath. No package is required for basic Web Bluetooth. If the site already works, keep the user's code. A missing method can also mean the browser, site permissions or page context need attention.

Use a guided install banner only on a public route with a shareable URL. On activation the banner can save or copy the complete URL and pass it to the setup page. For a private path, query or fragment show a plain [setup link](https://beacio.com/setup) with `rel="noreferrer"` and ask the user to return manually.

## Recommended call
`initBeacio({ operatorName })`, guarded on the missing native API so it is a no-op where Web
Bluetooth already exists:

<!-- onboarding:recommended-banner -->
```typescript
import { initBeacio } from '@beacio/core/detect'

// Only guide install when the W3C surface is absent (iOS Safari without the extension).
if (navigator.bluetooth === undefined) {
  initBeacio({ operatorName: 'YourApp' })
}
```

Do not infer whether an iOS extra is available from the standard interface. Check the relevant method on `window.beacioIOS`, then handle denial and show a useful recovery path. See the [quickstart](https://beacio.com/docs-md/quickstart.md).

## Lower-level options

Use `showInstallBanner` to display the banner yourself or `BeacioProvider` in a React client to manage setup for a component tree. Install `@beacio/react` and `@beacio/core` for the provider. Keep optional `@beacio/core/auto` separate from the manual banner. Avoid duplicate prompts. In plain HTML a simple link works without scripts.

## Verify

Test from a user gesture in an HTTPS Safari tab. Turn on the extension and allow site access. Return and reload if requested. Keep the connect action separate from installation. Use `npx --yes --package=@beacio/mcp@2.2.4 beacio check` as an optional local check. Confirm the result on a phone.
