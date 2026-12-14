# Work with any BLE protocol

Start with the product the user requested. Reuse an existing protocol library, test vectors or firmware documentation. A profile can help with parsing. Its absence never excludes a device.

## Foreground scan

A broadcaster can be useful without GATT. For a live view, check `typeof navigator.bluetooth?.requestLEScan === 'function'`. From the Scan tap, add an `advertisementreceived` listener to `navigator.bluetooth` and call `requestLEScan({ filters: [{ services: [serviceUUID] }], keepRepeatedDevices: true })` on that object. Use a documented advertised service. Validate the matching data frame before displaying a reading and keep payloads local. Remove the listener on rejection, Stop or page exit. Call `scan.stop()` on the returned handle, including if Stop came before the handle arrived. A foreground scan needs no website pass. For alerts while away see [background beacons](api-reference.md). If scanning is missing, keep the scan-only goal clear and offer a supported browser or simulated packets.

## Unknown device or custom service

1. Offer a local, read-only “Find my device” action. Trigger the chooser from a tap. Narrow filters to what the device actually advertises. If no reliable filter is known, use `acceptAllDevices: true` without `filters` and list known services in `optionalServices`.
2. Inspect only permitted advertisements and granted services. A name filter or broad chooser alone grants no services. `getPrimaryServices()` cannot enumerate ungranted services. Ask for the model or documented UUID, then offer a fresh tap for any additional grant. Feature-detect optional scanning separately.
3. Accept the user's 128-bit UUIDs and frame definitions. Names, advertised data and writable flags cannot establish command semantics. Validate lengths, endianness and flags with known and truncated test packets. Keep fingerprints and readings local.
4. Distinguish BLE data from pairing-only BLE and other transports. For a proprietary handshake require a vendor-supported route. For a Zigbee-only device explain the transport mismatch. Keep simulated behavior clearly labelled while evidence is missing.

## Optional protocol evidence

**CLI availability** · Keep your CLI or MCP version (`beacio-mcp` → `beacio`) even if bundled examples use an older one. For a new setup, check `npx --yes --package=@beacio/mcp@2.2.4 beacio --help` and list commands with `npx --yes --package=@beacio/mcp@2.2.4 beacio --json`. Reuse the launcher through `beacio`.

For a documented interface, see the [device catalog](https://github.com/wklm/beacio-sdk/tree/main/packages/core/src/devices) or `beacio://profiles` on a configured local server. If available, run `beacio devices`. Append one public profile ID for packet examples, minimum confirmations and source licences. Use the phone for matching. No private device inputs are needed.

For a matching SwitchBot Curtain or Curtain 3, start in the [simulator](https://github.com/wklm/beacio-sdk/tree/main/examples/curtain). A local CLI with the `app` command can create that page in an empty folder with `beacio app switchbot-curtain` or `beacio app switchbot-curtain-3`. Standard browsers need no SDK to run the example. Confirm the label before status queries. A shared service can belong to a light or a plug. Keep controls disabled until you know the exact protocol, calibration, direction and target. Acknowledgement alone cannot prove final position.

## Examples of what to verify

- **Overnight tracker** — for a band broadcasting the standard Heart Rate Service, subscribe to `heart_rate_measurement`. Hex `00 48` means 72 bpm, `01 2c 01` means 300 and `01 2c` is truncated. See the [complete receiver](quickstart.md). Offer a [background connection](api-reference.md) when locked. Handle gaps and distinguish measured heart rate from recorded sleep history, which needs separate evidence and authorization. Avoid inferring sleep stages from heart rate alone.
- **Lights or curtains** — confirm model, firmware, authorization and calibration. Subscribe before sending. Confirm the user's allowed actions per device and session. Verify actual state after a change. On busy, low power or disconnect, show the error and check state before the next deliberate action. Never replay a movement automatically.
- **Custom dashboard or wallet** — use the documented transport and local parsing for e-scooter or racing ECU telemetry, or a vendor-authorized transaction flow for a wallet. Keep signing keys on the signer. Confirm every critical action individually.
- **Phone as a service** — use [peripheral mode](api-reference.md) with a custom protocol the user controls. Test from another BLE central.
