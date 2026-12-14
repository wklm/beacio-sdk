# Install, diagnose and recover

| Observation | Next action |
| --- | --- |
| Missing standard API on iPhone or iPad | Use iOS or iPadOS 18+ and a regular HTTPS Safari tab. [Install and enable beacio](https://beacio.com/setup). Open Settings → Apps → Safari → Extensions → beacio. Turn on Allow Extension, then under Permissions choose Other Websites → Allow. Return and reload if needed. |
| Builder preview or standalone Home Screen web app | Open the actual HTTPS link directly in Safari. A cross-origin frame needs Bluetooth delegation from the parent policy and frame. Use a top-level page for the four iOS extras. |
| Installed but site inactive | For a central, a tap on Connect can initiate activation. For “User has not enabled Web Bluetooth for this origin.”, activate the site in Safari. On iPhone, tap Page Menu. On iPad in full-width Safari, tap Manage Extensions in the address bar. Choose beacio → Enable Web Bluetooth and retry. Avoid a dummy chooser. |
| `getAvailability()` returned false | Check context, policy, permissions and Bluetooth. A failed query alone cannot establish that the extension is missing. |
| No device selected | Check broadcast mode or filters. Leave retry to a fresh user gesture. |
| Service refused | Check grants, blocklist and the actual protocol. Name filters need `optionalServices`. |
| No readings after reconnect | Discover services and characteristics again. Attach the listener before starting notifications. Avoid duplicate listeners. |
| iOS extra failed | Distinguish a missing method, a pending check, pass refusal and a stopped companion. Use the specific reason. See [requirements](api-reference.md). |

## Optional SDK for an existing app

A working HTTPS site can keep its own HTML and JavaScript. Use a guided install banner only on a public route with a shareable URL. On activation the banner can save or copy the complete URL and pass it to the setup page. For a private path, query or fragment show a plain [setup link](https://beacio.com/setup) with `rel="noreferrer"` and ask the user to return manually.

To add the banner in a bundled app, install `@beacio/core` and use its detect subpath.

```js
import { initBeacio } from '@beacio/core/detect';

if (navigator.bluetooth === undefined) {
  initBeacio({ operatorName: 'YourApp' });
}
```

Use a clean URL for setup. Do not copy private query strings, fragments, credentials or sensor data into return links. Keep existing application instructions. If a classic `browser-auto.global.js` bootstrap is explicitly wanted, verify the artifact and place it before any script that reads Bluetooth at parse time. Loader stubs may expose a method on unsupported platforms. Verify real behavior. Preserve native Chrome support.

Use the local migration tool only when appropriate. Inspect its proposed edits before applying them. Check for additional service grants that name filters cannot infer. Keep setup help separate from chooser actions and never replay a pending write after setup.
