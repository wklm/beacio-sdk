# Build a Bluetooth LE web app

Safari has no built-in Web Bluetooth. The free **beacio Safari extension** provides `navigator.bluetooth` on iPhone and iPad. Existing Web Bluetooth apps can work with no code changes. The SDK is optional. Keep native support on other platforms and preserve the user's framework, visual design and BLE protocol.

[Start with runnable HTML](https://beacio.com/docs-md/quickstart.md) or read the [offline skill](skills/web-bluetooth-device-app/SKILL.md). Start with the requested behavior and who connects to whom. Ask only for a blocking missing fact.

- For GATT call `navigator.bluetooth.requestDevice` directly from a tap. Ask for the right services. A name filter or `acceptAllDevices` grants no service by itself. Use `optionalServices` for additional UUIDs. Attach listeners before enabling notifications. Reacquire GATT objects and restore listeners on reconnect.
- For live broadcasts, check `navigator.bluetooth.requestLEScan` separately and stop scanning when done. A beacon need not support GATT.
- For a locked-screen session, local alerts, beacon scans or timed writes, check the exact `window.beacioIOS.backgroundSync` method. For phone-as-peripheral, use `window.beacioIOS.peripheral` directly. No chooser is needed. Verify [companion and website pass requirements](https://beacio.com/docs-md/premium.md). Make Stop available after reload.
- For a noncritical reply to a GATT notification, consider a [background rule](https://beacio.com/docs-md/premium.md#reply-to-a-gatt-notification). Obtain separate approval and verify Stop in beacio even if the page closes.
- Use a documented protocol. Profiles are optional. If the device is unknown, try a [read-only finder](https://beacio.com/docs-md/recipes.md). Respect blocked services and vendor authentication. Never automate firmware or DFU.
- **Write approval** · Start read-only. Confirm actuator writes per device and connection session. Reset consent on disconnect, reload, target change or revocation. Confirm every critical write and approve persistent actions separately. Never automate firmware or bypass vendor authentication.
- Provide an authorized, stable HTTPS preview link. In Safari [enable beacio](https://beacio.com/setup), grant site access and return to the app. Open a regular tab outside a preview frame. Test cancellation, recovery, disconnect, actual readings and Stop. Identify simulations and physical checks separately.

For a documented interface, check the [profile facts, packet examples and sources](packages/core/src/devices/README.md). [The curtain app](examples/curtain/) runs in a simulator. Confirm exact hardware and firmware before any real command. Keep unrelated designs and custom protocols independent of these examples.

## Optional tools

Install `@beacio/core` for the `Beacio` class. Its `@beacio/core/detect` and `@beacio/core/profiles` imports are subpaths of core. Install `@beacio/react` with core for React hooks. Use `initBeacio` from the detect subpath for a setup banner only if it is useful and the URL is safe to share.

**CLI availability** · Keep your CLI or MCP version (`beacio-mcp` → `beacio`) even if bundled examples use an older one. For a new setup, check `npx --yes --package=@beacio/mcp@2.2.4 beacio --help` and list commands with `npx --yes --package=@beacio/mcp@2.2.4 beacio --json`. Reuse the launcher through `beacio`.

- [Core SDK](packages/core/AGENTS.md) · [Typed profiles](packages/core/src/profiles/AGENTS.md) · [React](packages/react-sdk/AGENTS.md)
- [Setup help](packages/core/detect/AGENTS.md) · [Service grants and frames](packages/AGENTS.md#safari-on-iphone)
- [Local MCP](packages/mcp/AGENTS.md) via `npx --yes --package=@beacio/mcp@2.2.4 beacio-mcp`
- [CLI](packages/mcp/README.md) via `npx --yes --package=@beacio/mcp@2.2.4 beacio --help`. If it lists `--json`, use `beacio --json` for action arguments and capability guides. Keep the original launcher through `beacio` and pass `argv.slice(1)` from the app root after validating `argv[0]`. For example, check a phone-as-peripheral app with `beacio check --intent peripheral --json`. For an older release, use the quickstart or [build this checkout](README.md#run-the-tools-from-this-checkout). Test in Safari.
- [Offline static build review](packages/mcp/README.md#review-a-static-build-for-safari) via `beacio preview dist --json` when listed. Choose only public files in a clean output directory. This release has no live beacio hosting. Get permission for the exact site and files before publishing. If no host is authorized, return the static directory. Check for an independent Stop control before using a temporary site for persistent work.

A clean static site can run without these tools. A passing code check does not verify a real device.

For TypeScript, add `@types/web-bluetooth` as a dev dependency. This SDK revision types `window.beacioIOS` and `characteristic.id` with `import type {} from '@beacio/core/global'`. Check your installed declarations and feature-detect the methods at runtime.

**Problem report** · Use only Docs URL, beacio version, Browser and version, OS and version, Stage, Error code, Next action. Mark missing facts as `unknown`. Preview locally before sharing. Omit private URLs, device names, identifiers, readings, payloads, user input, credentials, logs and exception text. If listed, `beacio report --help --json` shows the options for a local draft. Ask before opening its prefilled link, which sends the draft to GitHub. Ask separately before posting to the [public tracker](https://github.com/wklm/beacio-sdk/issues).
