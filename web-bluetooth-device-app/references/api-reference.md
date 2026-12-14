# Background work and peripheral mode on iPhone

Use `window.beacioIOS` after site activation. Check the exact method with optional chaining. For example, `typeof window.beacioIOS?.peripheral?.advertise === 'function'`. A successful `getCapabilities()` cannot tell you whether the companion app is running or a website pass is active. Handle the actual rejection. Keep standard Web Bluetooth independent of these checks.

Use a top-level Safari tab at a stable HTTPS domain and port. The four extras below need a [website pass](https://beacio.com/docs#registered-websites). An unregistered website can try them for 30 days from the first request for its pass. The trial needs no email or form. Active registration covers the extras listed for that website. Use a domain name. An IP address, localhost or embedded page cannot use the four extras. Never submit contact details or a site without permission.

Each background registration expires 30 days after its own creation. The website pass follows a separate schedule. On return check which registrations are still listed. Ask before starting another.

## Keep a session alive

A Lock Screen hold and Live Activity may follow an existing connection automatically. There is no JavaScript switch for these. For explicit continuity, run the companion app and use `window.beacioIOS.backgroundSync`, called `sync` below.

1. Before `sync.requestBackgroundConnection({ deviceId: device.id })`, reconcile `await sync.getRegistrations()` with the app's local record of approved actions, registration IDs and target. Handles may omit device and program details. A connection-only request can retain a previous program for that device or replace another device's connection. If ownership is unclear, leave existing registrations alone and stay in the foreground.
2. Keep the connection's `createdAt` with that record. Registrations can outlive a tab or reboot. Show pending, active and stopped states. All tabs on an origin share a connection. A replacement can reuse its ID. Recheck `getRegistrations()` just before Stop. Compare type, ID, timestamp and any rule. A timestamp can repeat and removal by ID is separate from listing. If a change or concurrent tab makes ownership uncertain, use background settings in beacio. Otherwise offer Stop via `await handle.unregister()` and verify removal.
3. On return, reread state. Reacquire services, characteristics and subscriptions after reconnecting. Show missing measurements as gaps. Test lock, radio loss, return and Stop on a real phone.

## Reply to a GATT notification

Platform support for background rules starts with iOS 26 and iPadOS 26. With a supporting beacio release, the companion can respond to a BLE device with the page closed. Check existing work in beacio and `getRegistrations()` first. Confirm the trigger, persistent effect, limits and independent Stop separately. Keep critical writes manual with confirmation every time.

- From a Connect tap, grant the required services, connect and await `startNotifications()` on the trigger.
- Optional `rule.setup` takes 1–8 ordered writes of `{ characteristic, value, response? }`. Check release support. Each value is a 1–512 byte `BufferSource` within the write limit. Use `response: 'required'` for a write with response, `'never'` for one without, or omit it to use the characteristic properties.
- Use only writes safe to repeat, such as enabling reports. With permission, send and verify them from the page first. Offer the same writes. Adding or changing setup needs fresh approval. The companion replays the list in order each time it starts listening, including on reconnect, service changes and app restart. After a device error it can retry from the first write even on the same connection.
- The Connect gesture can expire. Use a fresh Offer tap for `sync.requestBackgroundConnection({ deviceId, rule })` without `program`. Never retry the offer automatically. On `SecurityError`, recheck the device, connection and live characteristics. After a disconnect, rediscover and resubscribe. Wait for another tap.
- A `BackgroundRuleInit` matches `when.dataPrefix` (a 1–32 byte `BufferSource`) on `when.characteristic`. It writes the next documented entry in `send.values` (an array of 1–8 distinct `BufferSource` values, each 1–512 bytes within the actual write limit) to `send.characteristic`. Use `Uint8Array` for each buffer. Matches during a write or within `minimumInterval` can be skipped. Set `stop.afterWrites` and `stop.afterDuration` (ms) per run. A later match can start another run under the same approval.
- The person approves in beacio. Check `registration.rule.state` (`prompt`, `granted`, `denied`) and `registration.rule.active` separately. Listen for `change` on the rule. A granted rule can be inactive. A denied replacement can leave an older rule running. If status is missing, check beacio before using manual controls.
- Test delivery and Stop in beacio. The approval can outlive `unregister()`. Stop pauses the rule. Removing the site in beacio revokes its approval and removes its other registrations too. Confirm that scope first.

## Alert on data or proximity

In a user action, check `await sync.requestPermission()` for `'granted'`. Registration can succeed while delivery is suppressed. Verify delivery separately. Use the companion app. Provide a foreground indicator when alerts are unavailable.

- **Data** — use `sync.registerCharacteristicNotifications({ deviceId, serviceUUID, characteristicUUID, condition, template })`. For a documented unsigned byte starting at offset zero, a threshold condition could be `{ decode: 'uint8', byteOffset: 0, operator: 'lt', threshold: 20 }`. A variable-width heart-rate packet cannot use this decoder reliably.
- **Proximity** — use `sync.registerBeaconScanning({ filters: [{ services: [advertisedService] }], template })`. Use a service actually advertised by that device. A name prefix alone is insufficient.
- For both, `template` includes `title` and `body`. Avoid sensitive lock-screen text. Omit the optional URL or use a clean same-origin route. Retain each registration's handle for `unregister()`.

## Schedule approved writes

For noncritical actions require explicit approval of the effect, device, timing, duration and Stop behavior. Use the live `characteristic.id` as `characteristicId`. A UUID cannot replace that handle. Supply only verified frames.

- Short runs while hidden can use `sync.declareProgram(program)` in the extension without the companion. Choose `activeWhen: 'pageHidden'`, bound `stop.afterWrites` and `stop.afterDurationMs`, and set `stop.onReturn` to `'end'` to avoid resuming on the next hide. Five minutes is the ceiling. Safari may suspend much sooner. A disconnect ends the program. The reply indicates an armed program and has no `unregister()` method.
- For a longer session, the running companion supports `sync.requestBackgroundConnection({ deviceId, program })` with `activeWhen: 'always'`, a uniform or split timer and a bounded stop. The companion writes at most once every two seconds, best effort. Explain foreground behavior too. Cancel the registration via its handle.

Confirm the [program fields and limits](https://beacio.com/docs-md/premium.md) against the shipping version before enabling writes.

## Advertise a custom service

Use the companion app. The [offline example](quickstart.md) shows a service a second device can read. No chooser is needed. If the site is inactive, use the [activation steps](troubleshooting.md).

- Use `window.beacioIOS.peripheral`. Define the service with `addService`, then `advertise` the service UUID. Exclude private information from advertising and public reads.
- For writes, listen for `writerequest` and validate the sender, protocol, length and `event.detail.value` DataView. Reject malformed data when the value is null or `event.detail.decodeError` is set. A zero-length DataView is a distinct case.
- Track `subscriptionchange`. Use `send({ serviceUuid, characteristicUuid, value })` for subscribers. `accepted` can be true without a subscriber. `sent` means iOS accepted the update immediately. `queued` can refer to older updates. Treat `notificationready` as a chance to retry. Verify the expected bytes on the receiving central.
- Stop outgoing sends and command handling as well as calling `stopAdvertising()`. Existing connections may remain. Verify with a second central before and after Stop.
