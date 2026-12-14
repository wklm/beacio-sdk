# Control one SwitchBot curtain from a web page

Open [index.html](index.html) locally and choose **Try simulator**. There is no build, account or Bluetooth requirement for simulation. For real control, serve the same file over HTTPS. On iPhone or iPad, Safari has no native Web Bluetooth. [Set up beacio](https://beacio.com/setup) and allow it on the site. Browsers with native Web Bluetooth can use it directly.

**Hardware status** · The example uses documented packets and has been tested with simulated devices. Physical model and firmware compatibility still need verification on a phone. Keep the motor in view with its physical controls accessible. Disconnecting ends the page's permission to send commands. A movement already underway can continue.

## Start with your own agent

**CLI availability** · Keep your CLI or MCP version (`beacio-mcp` → `beacio`) even if bundled examples use an older one. For a new setup, check `npx --yes --package=@beacio/mcp@2.2.4 beacio --help` and list commands with `npx --yes --package=@beacio/mcp@2.2.4 beacio --json`. Reuse the launcher through `beacio`.

If the installed server lists the profiles, ask it to use `beacio_example` with `{"profile":"switchbot-curtain"}` or `{"profile":"switchbot-curtain-3"}`. The same page is available through the local CLI in an empty app folder with a version of `@beacio/mcp` that includes the examples.

```sh
beacio app switchbot-curtain
beacio check
```

For Curtain 3, use `app switchbot-curtain-3`. Both examples let you select the exact model. For a different or unknown device, use `app custom` or the agent's read-only service inspector. Check the physical model and ask for the vendor's protocol. A name and a shared UUID cannot distinguish a curtain from a blind, light or plug. For authenticated BLE use the vendor's authorization flow. A Zigbee or Wi-Fi-only model needs a different interface.

## Try it safely

1. With **Try simulator**, read the sample details, allow simulated movement and try Open, 50% closed and Close. On Curtain 3 try each speed. Try Busy, Low battery and Disconnect. A failed movement ends the session. Exit the simulator before choosing real hardware.
2. Open the HTTPS page directly in Safari outside any preview frame. Select the model, tap **Choose device**, and choose the intended curtain. Cancel once and check that another tap is needed. The page subscribes to replies without sending a command.
3. Check the physical label, the unverified chooser name and the model's documented unencrypted BLE interface. Mark the match only when sure. **Read curtain details** sends two read-only requests via the command characteristic. Check the reported battery, raw firmware byte, direction and position. Verify compatibility against the vendor's documentation for your exact firmware. A valid reply alone cannot establish compatibility.
4. Proceed only for one calibrated, stationary curtain with a clear path. Confirm movement for this connection. Try Open, 50% closed and Close, waiting after each for the displayed confirmation and inspecting the curtain itself. **Refresh** reads the actual state. The slider accepts whole percentages closed.
5. Uncheck permission. Movement controls should disappear. Switch away and return. Reconnect manually and confirm a new session starts without permission. On an error check the motor and read its actual position before another action. Never resend a movement automatically.

The page keeps data in memory and has no analytics, uploads or remote script dependencies. Setup opens a clean link without the app URL. Hosting and the beacio extension have their own network behavior. See the [privacy policy](https://beacio.com/privacy).

## How the control session works

```mermaid
flowchart TD
  Idle -->|Try simulator| Sample
  Idle -->|Choose from a tap| Discover
  Discover -->|Disconnect, hide or leave| End
  Discover -->|Subscribe and verify physical model| Inspect
  Sample -->|Virtual replies| Inspect
  Inspect -->|Read calibrated single curtain and idle position| ReadOnly
  ReadOnly -->|Confirm target, firmware and direction| Enabled
  Enabled -->|Revoke| ReadOnly
  Enabled -->|Select a position| Recheck
  Recheck -->|Configuration unchanged| SendOnce
  SendOnce -->|Acknowledgement| PollStatus
  PollStatus -->|Settled at target| Enabled
  PollStatus -->|Moving or position differs| PollStatus
  PollStatus -->|Limit reached| End
  Recheck -->|Incompatible or uncertain| End
  Inspect -->|Fault, chain or unexpected reply| End
  Enabled -->|Disconnect, hide or leave| End
  End -->|Fresh choice required| Idle
```

Disconnect cancels a pending connection. A new tap can start a fresh session immediately. A late reply cannot transfer permission or disconnect a retry on the same device.

Each operation waits for its write and its notification. The two readbacks have the same size and no request ID. A lost or ambiguous response invalidates the session. A busy, low-power, protected or disconnected device cannot trigger an automatic movement retry. The static check recognizes the marked example and reviews its service grant, characteristic roles, movement guard and final readback. Test any adapted code separately.

| GATT role | UUID |
| --- | --- |
| Service in `optionalServices` | `cba20d00-224d-11e6-9fb8-0002a5d5c51b` |
| Command with response | `cba20002-224d-11e6-9fb8-0002a5d5c51b` |
| Reply notification | `cba20003-224d-11e6-9fb8-0002a5d5c51b` |

The service need not be advertised. This example grants it explicitly. The commands below are hexadecimal. Position is a percentage closed, from `00` open through `64` closed.

| Request | Frame | Meaning of success |
| --- | --- | --- |
| Basic information | `57 02` | Check calibration, fault, chain length, motion, firmware and direction. |
| Curtain to 50% | `57 0F 45 01 05 FF 32` | Acknowledgement only. |
| Curtain 3 to 50% | `57 0F 45 01 05 00 32` | High speed. Low speed uses `01` before the percentage. Acknowledgement only. |
| Extended status | `57 0F 46 81 01` | Confirm a single stationary curtain with no delay at the requested position. |

## Sources and rights

These are independently implemented examples based on protocol facts. The vendor documentation for [Curtain](https://github.com/OpenWonderLabs/SwitchBotAPI-BLE/blob/d24982611f3c2a495f49fcd86191c08b6bf52fa9/devicetypes/curtain.md) and [Curtain 3](https://github.com/OpenWonderLabs/SwitchBotAPI-BLE/blob/d24982611f3c2a495f49fcd86191c08b6bf52fa9/devicetypes/curtain3.md) has no declared open-source licence at that revision. The endpoint convention was cross-checked against [pySwitchbot](https://github.com/sblibs/pySwitchbot/blob/bc0a5325e8f192ea6b2547d5c3bf70d1d327a803/switchbot/devices/curtain.py), MIT. See the optional [device library](https://github.com/wklm/beacio-sdk/tree/main/packages/core/src/devices) for additional profiles, pure packet codecs, example replies and source records.
