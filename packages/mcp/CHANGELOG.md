# Changelog

All notable changes to `@beacio/mcp` will be documented in this file.

## 2.2.4

- The CLI accepts `--help` and `-h` for every command. With `--json` read one result, including structured errors. Exit 0 includes review findings, 1 means error findings or failure, and 2 means invalid usage. MCP errors include the same code, remedy, retry guidance and documentation link. Tool schemas reject unexpected fields.
- Preview versioned `AGENTS.md` and `CLAUDE.md` changes, including removal, and use only the approved digest. Static build review works offline. An optional temporary public link requires separate permission and a local Cloudflare connector. Hosted publishing is closed.
- `beacio report` and `beacio_report_draft` prepare a redacted issue draft offline. Neither opens the link or submits it.
- Create a single-page app with `beacio app` or `beacio_example`. The SwitchBot Curtain and Curtain 3 examples include local simulation, per-connection movement permission and status readback. Hardware testing is pending.
- Start with a BLE page for any service, with no SDK or framework required. Choose foreground, background, alerts, beacons, bounded programs, peripheral or Lock Screen behavior by intent.
- The local CLI preserves existing projects. Preview static-site fixes and optional project instructions separately. Source checks report uncertainty and never verify hardware.
- The MCP server returns structured results alongside serialized text. Clients can list and read the documented resource URIs. The workspace build includes the verified BLE skill as ordinary Markdown resources.
- Migration for tool clients. Updated plans omit bootstrap and attribution fields. Read the HTML create action for a new page and use typed findings for existing sites. Apply only reviewed edits to the exact original slices.
- Lockstep with App Store 2.2.4; every published `@beacio/*` package moves together. The
  `@beacio/core` range moves to `^2.2.4`. The emitted CDN/install URL moves 2.2.3 -> 2.2.4.
- The `beacio://changelog` resource gains a 2.2.4 section. No 2.2.3 was published to npm: this package
  goes from 2.2.2 to 2.2.4.
- `beacio_prepare_registration_request` prepares an optional registration request for the four iOS extras. Send only for the stable production origin after intake opens and the operator approves.

## 2.2.3

- Lockstep with App Store 2.2.3; every published `@beacio/*` package moves together. The
  `@beacio/core` range moves to `^2.2.3`.
- No tool, resource or prompt was added or removed, and no schema changed. The emitted CDN/install
  URL moves 2.2.2 -> 2.2.3 (`beacio_install_plan`, `beacio_example`, `beacio_patch_existing_app`
  and `beacio init`). The `beacio://changelog` resource gains a 2.2.3 section; its 2.2.2 section is
  now dated November 2026, lists the removals, the tool rename and the additions that 2.2.2
  shipped, and no longer says that 2.2.2 changed no tool, resource or prompt surface.

## 2.2.2 — 2026-11-30

- The website pass: the `backgroundSync`, `notifications`, `beacons` and `peripheral` entries of
  `beacio_ios_extras_guide`, the `beacon` and `peripheral-chat` examples of `beacio_example`, the
  `device-disconnects` and `notifications-not-firing` texts of `beacio_troubleshoot` and the
  install plan's `include_ios_extras` step say that the website needs a website pass, and link to
  https://beacio.com/docs#registered-websites. A new note of `beacio_detect_ios_support` names
  the four iOS extras that need a website pass. A page another website embeds, an IP address and
  `localhost` cannot use the four; the standard API is unchanged there. `NotSupportedError` now
  has three causes in these texts, told apart by the rejection's `message`: the platform, no
  website pass, or the companion app not running; the examples log `err.message`, and the two
  example pages show "This feature is not available here." (was: a line that named the platform
  alone). The `liveActivity` entry says that the Lock Screen hold needs no website pass. The
  `notifications-not-firing` answer of `beacio_troubleshoot` and the `beacon` example's
  preconditions no longer say that opening the companion app once is enough: a registration made
  while the app is not running rejects with a `NotSupportedError`. No tool, resource or prompt
  surface change.
- `beacio_detect_ios_support` and the `extension-not-detected` checklist of `beacio_troubleshoot`
  cover Safari on a Mac: `isMacSafari(navigator)`, the macOS 26.0 floor on an Apple silicon Mac,
  the site grant in Safari's extension settings, and `initBeacio()` serving a Mac. No tool, resource or prompt
  surface change.
- `beacio_install_plan`'s `include_ios_extras` step and the `beacio_ios_extras_guide`,
  `beacio_example` and `beacio_detect_ios_support` texts say that `'beacioIOS' in window` means the
  beacio extension is on the page, not that a method is supported, and that a method the platform
  does not support rejects with `NotSupportedError`; the examples catch it (was: gate on the
  presence check alone).
- **Breaking: the iOS extras tool and its names are renamed, with no alias**. The
  tool `beacio_premium_guide` is now `beacio_ios_extras_guide`, the install plan's input
  `include_premium` is now `include_ios_extras`, and the detection snippet's variable
  `hasPremiumIOS` is now `hasIOSExtras`. The old names are gone, and nothing maps them to the
  new ones: a call to `beacio_premium_guide` is a call to an unknown tool, and an
  `include_premium` input is ignored (the input object drops unknown keys), so the install plan
  simply leaves out the iOS extras step. The guide's
  descriptions, the install plan's iOS extras step and the beacon and peripheral examples now say
  only what each extra is and what it needs.
- **`beacio init` takes no API key**. The `--key` option and the `BEACIO_API_KEY`
  variable are gone, and so is the key check against beacio.com. `--key` is now an unknown option:
  `init` prints the error and exits 1, as it does for any option other than `--framework`. The
  snippets carry no key: `initBeacio({})`, and for Next.js
  `<BeacioProvider config={{ installPrompt: true }}>`.
- `beacio init --framework` takes only a known framework name, once, and says which names are
  valid otherwise; `init --help` and `-h` print the help and change nothing.
- The `ex:react-provider` and `ex:detect-index` examples and the install plan's banner note no
  longer mention a key; the provider example lists the real config fields.
- Removed the opt-out telemetry. The server no longer POSTs an event per tool call, so
  `BEACIO_MCP_TELEMETRY`, `DO_NOT_TRACK`, `MCP_CLIENT` and `MCP_CLIENT_VERSION` no longer do
  anything and can be dropped from client configs. The endpoint has received no event since
  2026-10-04.
- `beacio init` on a plain HTML project no longer writes a `<meta name="beacio-key">` tag. Nothing
  read it: `@beacio/core/auto` takes no API key. The snippet is now the module script alone.
- `beacio://errors` names raw errors of `@beacio/core` that are not a `BeacioError`.
  It said that all errors are `BeacioError`s; it now says that not every error is one, and that
  its list of raw errors is not complete. The list:
  - An aborted `connect()` or `connectWithRetry()` rejects with a `DOMException` named
    `AbortError`, either because `disconnect()` was called before it completed or because the
    underlying `gatt.connect()` rejected with `AbortError`, which is passed through unchanged;
    test for it with `isAbortError(err)`.
  - A call such as `read()` or `write()` on a service that the `requestDevice()` options did not
    declare rejects with a `DOMException` named `SecurityError`.
  - A `read()` or `write()` on a connected device rejects with a `TypeError` when the service or
    characteristic is neither a UUID nor a known Bluetooth SIG name.

  The retry line names `device.connectWithRetry()` as what re-attempts a retriable code; it named
  `withRetry`, which `@beacio/core` no longer exports.
  The `INVALID_PARAMETER` cause now scopes a bad UUID to `requestDevice()` options, where such a
  name rejects with that code.

The entries below were written on 2026-10-31, when the version number moved. The entries above
were written after them: where the two differ, the entries above describe the released 2.2.2.

- Lockstep with App Store 2.2.2; every published `@beacio/*` package moves together. There is no
  2.2.1 npm release. Dependency ranges move: `@beacio/core` `^2.2.2`, `@modelcontextprotocol/sdk`
  `^1.32.1`, `zod` `^4.6.7`.
- `beacio_troubleshoot` routes the site grant through "the Page Menu button at the left end of the
  address bar → beacio" (was "the aA button → Manage Extensions").
- The iOS extras guide points white-label enquiries at the beacio.com "Talk to us" contact form;
  the pricing page it linked is retired.
- `beacio_patch_existing_app` and `beacio migrate` find the iOS `options` branch with a syntax scan,
  so a `}` inside a string, comment, template literal or regular expression in that branch no longer
  ends it early.
- Resource text now matches `@beacio/core`: `beacio://docs/api` and `beacio://schema` show
  `resolveUUID(nameOrUUID, kind?)`, `BeacioDevice.name` as `string | null`, and a `defineProfile`
  config shape that compiles and runs (capability tuples, `parse` / `serialize`, `writeChar`,
  `connect()` first). `beacio://schema` also declares the `defineProfile` types,
  `WriteMode` / `WriteOptions` / `WriteLimits`, `BaseProfile.dispose()` and `HeartRateData`'s
  nullable fields. The `beacio://profiles` example has capabilities and resolvable UUIDs, and
  `beacio://uuids` drops the `gap` and `gatt` aliases, which no resolver accepts.
- The emitted CDN/install URL moves 2.2.0 -> 2.2.2 (`beacio_install_plan`, `beacio_example`,
  `beacio_patch_existing_app` and `beacio init`), and the `beacio://changelog` resource gains a
  2.2.2 section.

## 2.2.0 — 2026-09-19

- Lockstep with App Store 2.2.0; every published `@beacio/*` package moves together.
- `beacio_troubleshoot` and the `detect-ios-support` data name the **Home Screen web app** case
  (iOS loads no Safari extensions in a standalone web app; the fix is to open the page in Safari).
- No tool, resource or prompt was added, removed or re-schema'd. The emitted CDN/install pin moves
  2.1.1 -> 2.2.0, and the `beacio://changelog` resource gains a 2.2.0 section.

## 2.1.1 — 2026-08-25

- Lockstep bump only. 2.1.1 is an **app-side release** (MetricKit crash-diagnostics forwarding and
  appex crash flushing in the Swift layer); every published `@beacio/*` package moves in
  lockstep with the App Store version.
- **No tool, resource or prompt was added, removed or re-schema'd** — the `beacio_*` MCP surface is
  identical to 2.1.0. The emitted TEXT does move: the CDN/install pin goes 2.1.0 -> 2.1.1 in
  `beacio_install_plan`, `beacio_example` and `beacio_patch_existing_app`, and the
  `beacio://changelog` resource gains a 2.1.1 section.

## 2.1.0 — 2026-08-25

- Version aligned with App Store / Safari extension **2.1.0** — every `@beacio/*` package now versions in lockstep with the app release.
- `@beacio/core` dependency range moves to `^2.1.0`.
- Registry descriptors (`packages/mcp/server.json` and both `docs/distribution/*/mcp-registry/server-manifest.json`) now agree on 2.1.0. `packages/mcp/server.json` had been stranded at 2.0.0 because `verify-version-sync.sh` did not cover it; it does now, both the server `version` and `packages[0].version`.
- No MCP tool or resource surface change relative to 2.0.0.

## 2.0.0 — 2026-06-16

- BREAKING (MCP resource URIs): every exposed resource now resolves under the `beacio://` scheme (`beacio://docs/quickstart`, `beacio://docs/api`, `beacio://profiles`, `beacio://uuids`, `beacio://errors`, `beacio://schema`, `beacio://changelog`). Update any cached resource URIs to the new scheme.
- The server identity (`com.beacio/mcp`) and the npm package name (`@beacio/mcp`) are unchanged — only the resource scheme moved. The rename has no shim: there are no consumers reading these URIs, so no dual-export or migration handler is provided.
