/**
 * The text of the beacio://changelog resource, which registerResources() in index.ts serves.
 * Moved from index.ts to keep that file under the 20,000-byte staged-file limit.
 */
export const CHANGELOG_TEXT = `# Beacio Changelog

## 2.2.4 (source, December 2026)

Check the published release separately. A version in source cannot establish availability on npm or the App Store.

### Local agent tools

- Create a single-page app with \`beacio app\` or \`beacio_example\`. The SwitchBot Curtain and Curtain 3 examples include local simulation, per-connection movement permission and status readback. Hardware testing is pending.
- Start with a BLE page for any service, with no SDK or framework required. Choose foreground, background, alerts, beacons, bounded programs, peripheral or Lock Screen behavior by intent.
- Discover machine-readable CLI actions and Safari capability guides with \`beacio --json\`. Review finished static files offline. This build has no live hosting.
- The local CLI preserves existing projects. Preview static-site fixes and optional project instructions separately. Source checks report uncertainty and never verify hardware.
- The MCP server returns structured results alongside serialized text. Clients can list and read the documented resource URIs. The workspace build includes the verified BLE skill as ordinary Markdown resources.
- Migration for tool clients. Updated plans omit bootstrap and attribution fields. Read the HTML create action for a new page and use typed findings for existing sites. Apply only reviewed edits to the exact original slices.

- \`beacio_report_draft\` and \`beacio report\` prepare the same redacted draft offline. Get permission before opening the GitHub link or sending.

### @beacio/core
- New type-only exports for a site's background rule include \`BackgroundRuleInit\`, \`BackgroundRuleSendInit\`,
  \`BackgroundRuleSetupInit\`, \`BackgroundRuleStatus\`, \`BackgroundRuleStopInit\` and \`BackgroundRuleWhenInit\`.
- A rule's optional \`setup\` lists 1 to 8 writes. The beacio app sends them in order each time
  it starts listening on a connection. The writes must be safe to repeat.
- Get profile facts, packet examples and optional write sessions from \`@beacio/core/devices\`.
  Recover manually after incomplete writes. Require a new user decision after missing consent.
- Peripheral write values are now typed as \`DataView | null\`. Check \`decodeError\` before use.
  Await \`stopAdvertising()\` to stop advertising. Refresh script hashes from \`dist/integrity.json\`.

### App / Safari extension
- Once the person approves a site's device rule, beacio runs it with Safari closed and the iPhone locked, keeps that device's link and reconnects it.
- One status per device on Home and in Settings › Sites, with Stop and Turn On; one Reconnect notice.
- Values kept during a lock are delivered once.
- Reset All Data no longer waits without end.
- A value a website's background notification keeps for its page arrives in order with the page's
  other kept values, and its record names the service and characteristic in the full form
  (\`0000180d-0000-1000-8000-00805f9b34fb\`, no longer \`180d\`), as every other kept value's does.

### @beacio/mcp
- \`beacio_prepare_registration_request\` prepares an optional registration request for the four iOS extras. Send only after the intake opens and the website operator approves the request.

## 2.2.3 (December 2026)

This source version did not ship on npm.

\`@beacio/core\` and \`@beacio/react\` have no source change since 2.2.2. \`@beacio/core\`'s
\`dist/auto.mjs\` is byte-identical, so an existing \`integrity=\` value keeps verifying. In
\`@beacio/mcp\`, the \`beacio_*\` tools differ only in the version of the URLs they emit, and this
changelog has new text.

### App / Safari extension
- \`getPrimaryService()\` and \`getPrimaryServices()\` return only a device's primary services, as
  the Web Bluetooth standard says.
- A device value's event time is now the moment beacio received it, so values that arrive together
  after a lock are not mistaken for new ones.
- The app now tells beacio's service, at most once a day, the address of each website that uses a
  Bluetooth device the user picked or scans after the user allowed it. This report and the request
  for a website's pass carry the app's version and build, the system version, the hardware model
  and a random installation ID that Reset All Data replaces, and the service stores the network
  address with each request. There is no setting for it. Details: https://beacio.com/privacy,
  "Websites Used with beacio" and "Website Passes".

## 2.2.2 (November 2026)

App Store 2.2.2 and every published \`@beacio/*\` package, in lockstep. There is no 2.2.1 npm
release.

### @beacio/core
- **Removed: the API key and the event reports.** \`@beacio/core/detect\` no longer exports its
  event report function or its key check function, and the package makes no background request.
  \`initBeacio\` takes no \`key\`, and the banner and onboarding options take no API key: passing one
  is a type error. The removed names are in the package's CHANGELOG.md.
- **Removed exports.** The testing mocks left the package root: import them from
  \`@beacio/core/testing\`, where \`mockDevices\` is named \`devices\`. \`readUint16BE\`, \`readInt16LE\`,
  \`readUint32LE\`, \`readFloat32LE\`, \`readUtf8\`, \`readBytes\`, \`percent\` and \`withRetry\` are gone, and
  so are \`DE_STRINGS\` from \`@beacio/core/detect\` and the \`./experimental/profiles/*\` subpath.
- **\`disconnect()\` aborts a pending connect.** A \`connect()\` or \`connectWithRetry()\` that has not
  settled rejects at once with an \`AbortError\` \`DOMException\`, not a \`BeacioError\`, and a raw
  \`AbortError\` from \`gatt.connect()\` passes through unchanged. New export \`isAbortError(err)\`.
- **Safari on a Mac.** \`initBeacio()\` and \`resolveOnboardingState()\` now serve Safari on a Mac;
  before, \`initBeacio()\` returned at once there and \`resolveOnboardingState()\` returned
  \`{ kind: 'unsupported' }\`. The beacio Mac app needs macOS 26.0 or later on an Apple silicon Mac.
  New \`@beacio/core/detect\` export \`isMacSafari(nav)\`.
- **New: \`writeInWindows(target, chunks, options)\`** sends many writes without response in windows.
  A rejected write is not retried: the call rejects with \`WRITE_INCOMPLETE\`.
- Auto-reconnect tries at once when the page becomes visible again, and makes no further attempt
  after a reconnect rejected with \`PERMISSION_DENIED\`.
- \`saveReturnContext()\` no longer calls \`navigator.storage.persist()\`, \`initBeacio()\` removes the
  return record once the extension is active, and \`forgetReturnContext()\` is a new export.
- The install banner and the \`presentError\` cards use one wording on every platform.
- \`connectWithRetry()\` needs \`AbortSignal.prototype.throwIfAborted()\`: Chrome 100, Safari 15.4,
  Firefox 97 or Node 17.3.
- The 2.2.2 extension answers \`navigator.permissions.query({ name: 'bluetooth' })\` itself, and the
  \`@beacio/core/auto\` shim stands down. Beside older extensions the shim's status is now a
  real \`EventTarget\`, and its state is \`'denied'\` where the frame's permissions policy blocks
  Bluetooth.
- \`resolveUUID(nameOrUUID, kind?)\`: a name in both registries (\`current_time\`) resolves as the
  requested kind, and device reads, writes and notifications ask for the characteristic.
- Write chunks are capped at 512 bytes, the Web Bluetooth maximum attribute value length.
- The install sheet and error card meet WCAG AA contrast (default accent \`#006edb\`), point to
  Safari's extension settings for the site grant, copy the plain page URL, and show a "Reload this
  page" card when the extension can only enable Bluetooth after a reload.
- \`@beacio/core/testing\`: \`MockBleDevice.name\` is \`null\` when unnamed, and an empty
  \`namePrefix\` filter throws \`TypeError\`.

### @beacio/react
- **Removed: the API key of the provider's config.** Passing one is a type error (the removed
  name is in the package's CHANGELOG.md), and the provider no longer reports a \`ble_request\`
  event. The iOS Safari install prompt is switched on by \`installPrompt: true\` (default off).
- **A cancelled connect is not an error.** The hooks treat the \`AbortError\` of a \`disconnect()\`
  during a pending \`connect()\` as a cancel; before, they showed it as \`GATT_OPERATION_FAILED\`.
- \`InstallationWizard\` keeps the return record through \`@beacio/core\` and removes it once the
  extension is active.
- Provider and hook callbacks (\`getDevices\`, \`requestLEScan\`, \`useScan().start\`,
  \`useConnection().connect\` and others) keep their identity, so effects keyed on them do not loop.
- Passing a different \`ble\` to \`BeacioProvider\` resets its devices, scan and availability for
  the new instance.
- \`DeviceScanner\` offers Start Scan again after a scan stops. The components and \`styles.css\`
  meet WCAG AA contrast.

### @beacio/mcp
- **Breaking: the iOS extras tool and its names are renamed, with no alias.** The iOS extras
  guide tool is now \`beacio_ios_extras_guide\`, the install plan's iOS extras input is now
  \`include_ios_extras\`, and the detection snippet's variable is now \`hasIOSExtras\`. A call to the
  tool's old name is a call to an unknown tool, and the old input is ignored. The old names are in
  the package's CHANGELOG.md.
- **\`beacio init\` takes no API key.** \`--key\` is an unknown option (\`init\` prints the error and
  exits 1), the API key environment variable does nothing, and the snippets carry no key.
- The opt-out telemetry is removed: the server sends no event per tool call, and
  \`BEACIO_MCP_TELEMETRY\`, \`DO_NOT_TRACK\`, \`MCP_CLIENT\` and \`MCP_CLIENT_VERSION\` do nothing.
- The iOS extras texts say that \`backgroundSync\`, \`notifications\`, \`beacons\` and \`peripheral\` need
  a website pass (https://beacio.com/docs#registered-websites), and that \`'beacioIOS' in window\`
  means the beacio extension is on the page, not that a method is supported: an unsupported method
  rejects with \`NotSupportedError\`.
- \`beacio_detect_ios_support\` and \`beacio_troubleshoot\` cover Safari on a Mac, and \`beacio://errors\`
  names raw errors of \`@beacio/core\` that are not a \`BeacioError\`.
- \`beacio_troubleshoot\` names the Page Menu route, and \`beacio_patch_existing_app\` finds the iOS
  options branch with a syntax scan.

### App / Safari extension
- Minimum iOS lowered to **18.0**.
- Faster write-without-response bursts, Web Bluetooth from the start of page load and after
  Back/Forward, the device picker above page dialogs, steadier notification delivery, the
  Permissions API, and website readings in the Live Activity.

Pick 2.2.2 for new installs.

## 2.2.0 (September 2026)

App Store 2.2.0 and every published \`@beacio/*\` package, in lockstep.

### @beacio/core
- **iOS Home Screen web apps are diagnosed** instead of being reported as "not installed". iOS loads
  no Safari extensions in a page opened from a Home Screen icon with "Open as Web App" on; the banner
  and \`resolveOnboardingState()\` now report a \`home-screen-web-app\` state that points the user to
  open the page in Safari. New \`@beacio/core/detect\` exports: \`isIOSHomeScreenWebApp\`,
  \`buildOpenInSafariUrl\`. No behaviour change in a normal Safari tab.

### @beacio/mcp
- \`beacio_troubleshoot\` and the iOS-support detection data name the Home Screen web app case. No
  tool, resource or prompt surface change.

### App / Safari extension
- Connect-timeout self-healing, device-picker supersession and Bluetooth-off handling, and scan
  isolation between tabs.

Pick 2.2.0 for new installs.

## 2.1.1 (August 2026)

A **lockstep patch release**. 2.1.1 is an app-side fix — MetricKit crash-diagnostics forwarding and
appex crash flushing in the Safari extension's Swift layer — and every published \`@beacio/*\`
package moves with the App Store version.

**No JavaScript source changed in this release.** \`@beacio/core\`'s \`dist/auto.mjs\` is
byte-identical to 2.1.0, so an existing \`integrity=\` SRI pin keeps verifying against the 2.1.1
bytes. The \`beacio_*\` MCP tool surface and the React hooks are likewise unchanged.

Pick 2.1.1 for new installs; 2.1.0 pins keep working.

## 2.1.0 (August 2026)

Every \`@beacio/*\` package now versions in **lockstep** with the App Store / Safari extension
release. The previous "packages version independently" policy is retired — pick the version that
matches the app.

### @beacio/core
- 1.2.0 → 2.1.0. The jump **skips 2.0.0 deliberately**: \`@beacio/mcp\` was already published at
  2.0.0, so the shared lockstep version had to clear it. There is no \`@beacio/core@2.0.0\`.
- No breaking API change relative to 1.2.0 — the major bump is the alignment, not a source change.

### @beacio/mcp
- 2.0.0 → 2.1.0; \`@beacio/core\` dependency range moves to \`^2.1.0\`.
- No MCP tool or resource surface change.

### @beacio/react
- 1.2.0 → 2.1.0; \`peerDependencies["@beacio/core"]\` moves to \`^2.1.0\`.

### @beacio/skill
- 1.0.1 → 2.1.0 to join the lockstep set.

### Safari extension / app
- The multi-step setup wizard is replaced by a single setup card with one-tap deep links.
- Sites you have allowed now activate automatically.
- Minimum iOS raised to **26.2**.

## 1.2.0 (July 2026)

### @beacio/core
- Version aligned with App Store / Safari extension 1.2.0.
- Stability freeze surfaces (internal slots, error matrix, batch GATT wire protocol, the experimental
  vendor-profile path). CDN / install pins move to \`@beacio/core@1.2.0\`.

### @beacio/react
- First stable release aligned with \`@beacio/core@1.2.0\` (\`peerDependencies\` \`^1.2.0\`).
- No breaking changes to the hook/component API relative to 1.0.0.

## 2.0.0 (June 2026)

### @beacio/mcp
- BREAKING: every resource URI uses the \`beacio://\` scheme (resource identity now matches the beacio brand). Update any cached resource URIs. Identity \`com.beacio/mcp\` unchanged.

## 1.0.0-beta.1 (March 2026)

### @beacio/core
- Initial release
- \`Beacio\` class with platform detection and device discovery
- \`BeacioDevice\` with full GATT operations: read, write, writeWithoutResponse, subscribe, notifications (async iterator)
- \`BeacioError\` with typed error codes and auto-classification from native errors
- UUID resolution: Bluetooth SIG names, 4-hex, 8-hex, and full 128-bit UUIDs
- Service and characteristic caching
- Automatic subscription cleanup on disconnect

### @beacio/core/profiles
- \`HeartRateProfile\` — heart rate measurement, sensor location, energy reset
- \`BatteryProfile\` — battery level read and notifications
- \`DeviceInfoProfile\` — device information service with readAll()
- \`defineProfile()\` factory for custom typed profiles
- \`BaseProfile\` abstract class with connect/stop/read/write/subscribe

### @beacio/react
- \`BeacioProvider\` context with @beacio/core/detect integration
- Hooks: useBeacio, useDevice, useNotifications, useCharacteristic, useScan, useConnection, useProfile, useBluetooth
- Components: DeviceScanner, ServiceExplorer, InstallationWizard
- Auto-detection of @beacio/core when installed alongside react SDK

### @beacio/core/detect
- iOS Safari extension detection
- Auto install banner for iOS users
- React provider component
- No-op on platforms with native Web Bluetooth

### @beacio/mcp
- MCP server for AI coding agents
- Consumer tools: beacio_install_plan, beacio_patch_existing_app, beacio_verify_integration, beacio_example, beacio_detect_ios_support, beacio_ios_extras_guide, beacio_troubleshoot, beacio_spec_citation
- Developer tools (--developer): beacio_dev_best_practices, beacio_dev_search_docs, beacio_dev_list_structure, beacio_dev_find_examples
- Resources: quickstart, api, profiles, uuids, errors, changelog
`;
