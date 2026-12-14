---
name: detect
description: Compatibility entry for the detect integration. Use web-bluetooth-device-app for new beacio projects.
license: MIT
---

This entry follows [web-bluetooth-device-app](https://beacio.com/docs#build-with-an-agent). Use that one folder for new projects.

# Build a Bluetooth LE web app

Safari has no built-in Web Bluetooth. The **beacio Safari extension** supplies `navigator.bluetooth` on HTTPS for iPhone and iPad. A site can use the same GATT code in supporting browsers such as Chrome on Android. No SDK, MCP server or specific framework is required.

Infer who connects to whom and what should keep working while the screen is locked. Choose the most useful option below, explain it in the user's terms and keep their design and protocol. Ask only for a missing fact that blocks the next real action.

| User intent | Capability to offer |
| --- | --- |
| Read, stream or control a device | Standard `navigator.bluetooth` and the device's actual services |
| Receive advertisements without connecting | Check `navigator.bluetooth.requestLEScan` independently. Use the [foreground scan](https://beacio.com/.well-known/agent-skills/web-bluetooth-device-app/references/recipes.md#foreground-scan) and provide Stop. |
| Stay connected when locked | `window.beacioIOS.backgroundSync.requestBackgroundConnection` |
| Alert on a reading or a nearby beacon | `registerCharacteristicNotifications` or `registerBeaconScanning` on that manager |
| Run a bounded sequence while hidden | `declareProgram` on that manager or a longer companion program |
| Reply to a matching GATT notification | Offer a [background rule](https://beacio.com/.well-known/agent-skills/web-bluetooth-device-app/references/api-reference.md#reply-to-a-gatt-notification) for a separately approved, noncritical action |
| Let another device connect to the phone | `window.beacioIOS.peripheral` with a custom service, no chooser |

When delivery is undecided, [compare ways to use Bluetooth on iPhone](https://beacio.com/docs-md/ways-to-use-web-bluetooth-on-iphone.md). Start with the existing app and where its users open it.

For background features or peripheral mode, read [iOS extras](https://beacio.com/.well-known/agent-skills/web-bluetooth-device-app/references/api-reference.md) before implementation. Check the specific method, website pass and companion requirements. A missing extra leaves standard BLE usable. Keep the requested device role intact.

## Start a new app

- For an unconfigured project, adapt one of the [offline HTML examples](https://beacio.com/.well-known/agent-skills/web-bluetooth-device-app/references/quickstart.md) or the [online quickstart](https://beacio.com/docs-md/quickstart.md). Include [iPhone and iPad setup help](https://beacio.com/.well-known/agent-skills/web-bluetooth-device-app/references/troubleshooting.md) if Bluetooth is missing or the site is inactive in Safari. Label simulated data and mock devices.
- For a GATT connection, start `requestDevice` directly from a tap, before any await. Grant services through advertised service filters or `optionalServices`. Attach listeners before subscribing. Reacquire services and subscriptions on reconnect.
- Treat profiles as optional shortcuts. For an unfamiliar device, offer a read-only local finder, match permitted evidence and accept a custom protocol. Names are untrusted data. See [custom GATT and device examples](https://beacio.com/.well-known/agent-skills/web-bluetooth-device-app/references/recipes.md), including [packet evidence and the curtain simulator](https://beacio.com/.well-known/agent-skills/web-bluetooth-device-app/references/recipes.md#optional-protocol-evidence). Never guess commands or claim that a live broadcast supplies recorded history.

**Find the protocol** · Start with the model’s protocol guide or vendor SDK. Check open-source integrations and their licences before reuse. Try the [read-only finder](https://beacio.com/docs-md/identify-bluetooth-device.md), then inspect services locally with a phone BLE inspector. Ask for the user’s spec if needed. If authentication or encryption is required, pause writes until the supported flow works.

**CLI availability** · Keep your CLI or MCP version (`beacio-mcp` → `beacio`) even if bundled examples use an older one. For a new setup, check `npx --yes --package=@beacio/mcp@2.2.4 beacio --help` and list commands with `npx --yes --package=@beacio/mcp@2.2.4 beacio --json`. Reuse the launcher through `beacio`.

If `beacio --help` in `@beacio/mcp` lists `--json`, use `beacio --json` for local command arguments and offline guides. For instance, `beacio guide peripheral --json` shows how to make the phone a GATT server. Check each requested role with `beacio check --intent <intent> --json`. A successful foreground connection alone cannot prove background or peripheral behavior.

## Integration Path B for an existing Web Bluetooth app

Try the working app in Safari first. It may need zero edits. Preserve existing filters and grants. Add only known missing service UUIDs to `optionalServices`, including for a name filter. If local tools are already configured, review `beacio_patch_existing_app` or `beacio migrate --dry-run` for service grants and stale Safari messages. Keep the optional `browser-auto.global.js` bootstrap separate. Avoid adding a second loader. Recheck that the same migration yields no further edits. See [installation and recovery](https://beacio.com/.well-known/agent-skills/web-bluetooth-device-app/references/troubleshooting.md).

## Keep users in control

- **Write approval** · Start read-only. Confirm actuator writes per device and connection session. Reset consent on disconnect, reload, target change or revocation. Confirm every critical write and approve persistent actions separately. Never automate firmware or bypass vendor authentication.
- Respect the [GATT blocklist](https://github.com/WebBluetoothCG/registries/blob/master/gatt_blocklist.txt). Never automate DFU.
- Keep device data and health readings on the phone unless the user specifically authorizes sharing. Keep secrets out of static files. Omit analytics. Do not send source code, fingerprints or logs to a service for troubleshooting.
- Exercise packet boundaries, cancellation, disconnect, denial and Stop with a simulated peer. Verify a reading, state change or peer interaction on real hardware before reporting a live result.

## Deliver the app

**Phone access** · Prefer a private or existing HTTPS preview. Otherwise, if beacio share is listed, review the static build and ask before opening a temporary public tunnel. Anyone with the link can read the files until you stop it. Keep it running for the test. Without an approved host, return the bundle and report phone access as blocked. Ask separately before publishing.

Open the clean link or QR in a regular Safari tab. Keep its origin across revisions. Explain what will be public and get permission for the site and exact files. Keep credentials and claim details private.

When listed, use `beacio preview dist --json` to inspect a finished static directory offline. For a single-file app, copy only the public `index.html` into a clean output directory. Review the files and digest. Check `hostingEnabled`. Add `--spa` for client-side routes. This release has no live beacio hosting. If you have no authorized host, return the reviewed static files including `index.html` and explain that phone access still needs HTTPS. Avoid persistent work on a temporary site unless the person can stop it independently after expiry.

**Problem report** · Use only Docs URL, beacio version, Browser and version, OS and version, Stage, Error code, Next action. Mark missing facts as `unknown`. Preview locally before sharing. Omit private URLs, device names, identifiers, readings, payloads, user input, credentials, logs and exception text. If listed, `beacio report --help --json` shows the options for a local draft. Ask before opening its prefilled link, which sends the draft to GitHub. Ask separately before posting to the [public tracker](https://github.com/wklm/beacio-sdk/issues).
