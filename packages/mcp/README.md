# @beacio/mcp

Build Bluetooth Low Energy web apps with your own coding agent. **Safari has no native Web Bluetooth. The [beacio Safari extension](https://beacio.com/setup) supplies `navigator.bluetooth` on iPhone and iPad.** Keep the same web app in browsers with native support. The SDK is optional.

beacio also lets your page request a connection while Safari is hidden, deliver alerts, monitor nearby beacons, run a bounded write program, or turn the phone into a GATT peripheral. Bring your own service UUIDs and documented protocols. The built-in examples are starting points for any BLE app.

## Give your agent a starting point

The [quickstart](https://beacio.com/docs-md/quickstart.md) works on its own. For a local MCP client with stdio support, add this entry to its configuration.

**CLI availability** · Keep your CLI or MCP version (`beacio-mcp` → `beacio`) even if bundled examples use an older one. For a new setup, check `npx --yes --package=@beacio/mcp@2.2.4 beacio --help` and list commands with `npx --yes --package=@beacio/mcp@2.2.4 beacio --json`. Reuse the launcher through `beacio`.

```json
{
  "mcpServers": {
    "beacio": {
      "command": "npx",
      "args": ["--yes", "--package=@beacio/mcp@2.2.4", "beacio-mcp"]
    }
  }
}
```

The package supplies two binaries. Select `beacio-mcp` for MCP and `beacio` for local project commands. Use a supported Node.js LTS release. The minimum runtime for this package is Node.js 20.19.0. The initial package installation may download dependencies. The server runs locally, uses bundled examples and makes no network requests. Your agent runs on your side. It controls what you send to its model provider.

Start with `beacio_install_plan` and `{}`. The response includes a standalone page, Safari setup, an overview of the extra features and documentation links. For a specific goal, set the optional `intent` field. For example, `{"intent":"peripheral"}` gives the phone the server role and skips the device chooser.

| Goal | Intent | What to verify on a phone |
| --- | --- | --- |
| Connect to an existing BLE device | `connect` | Select the device and inspect its documented service locally. |
| Keep a sensor connected while hidden | `background` | Compare delayed readings to device history. Mark gaps. |
| Notify on a value change | `alerts` | Confirm notification permission and actual alert delivery. |
| Notice a nearby advertisement | `nearby` | Scan while visible. For background alerts use `beacio_ios_extras_guide` with `beacons`. |
| Let another device connect to the phone | `peripheral` | Match the expected bytes on the receiving device for each requested direction. Verify Stop on both devices. |
| Run bounded writes while hidden | `programs` | Confirm the target and effect, arm a known frame and exercise Stop. |
| Show a current value while locked | `lock-screen` | Check the companion app and Live Activities settings. |

**For a wristband**, try `beacio_example` with `{"profile":"heart-rate"}` for live readings. The background example adds a separate user action to keep a connection and stop it. Companion buffering is limited to one hour and 16 MB per site. Verify the band's history protocol before promising overnight coverage.

**For Bluetooth curtains**, check the exact model. For one SwitchBot Curtain or Curtain 3, ask `beacio_example` for `{"profile":"switchbot-curtain"}` or `{"profile":"switchbot-curtain-3"}`. The [single-page app](https://github.com/wklm/beacio-sdk/tree/main/examples/curtain) includes a local simulator and separate real-device controls. Start with the simulator. Match the physical model before sending status queries. Verify the firmware supports the commands before enabling movement. Acknowledgement alone cannot prove the curtain reached its target. Hardware verification is pending.

**For a custom device**, use `{"profile":"custom"}`. Choose a listed service or enter any service UUID in the page to inspect granted characteristics. You can explicitly look for all the listed services without reading any values. The shared SwitchBot service requires separate model evidence. A writable property alone cannot establish what a command does. Keep unknown devices read-only. Respect blocklists. Never automate DFU.

**Write approval** · Start read-only. Confirm actuator writes per device and connection session. Reset consent on disconnect, reload, target change or revocation. Confirm every critical write and approve persistent actions separately. Never automate firmware or bypass vendor authentication.

## Try it in Safari

1. Save a new standalone page from `actions.files_to_edit[0].insert` or the example's `html`. For an existing site, preserve its architecture. Turn the example controls into browser-side handlers. A working Web Bluetooth site may need zero edits.
2. Run the existing build and tests. Open an authorized HTTPS preview directly in Safari, outside the builder's frame. If needed, [set up beacio](https://beacio.com/setup) and allow it on the site.
3. Start the chooser directly from a tap for central apps. Advertisement-only apps can use `navigator.bluetooth.requestLEScan()` from a tap. No chooser or website pass is needed for a foreground scan. Check each extra separately on the phone and verify Stop. Describe simulated, blocked and verified features separately.

[Background sync, scans, programs and peripheral mode](https://beacio.com/docs-md/premium.md) require a website pass for a top-level HTTPS DNS hostname. Open the site outside an embedded preview. IP addresses and localhost cannot use the four features. An unregistered website can try them for 30 days from the first request for its pass. No email or form is needed. Background connections, alerts, beacon scans and peripheral mode need the companion app. A declared program runs in the extension for up to five minutes and may stop sooner. Standard BLE and the automatic Lock Screen hold require no website pass.

First use needs no registration. Use the operator’s stable production HTTPS origin. Never register temporary previews. For a [claimed hosted app](PREVIEW.md#website-registration), verify its status privately with permission and arrange a manual authority check.

1. `beacio_prepare_registration_request` only prepares a local draft. Check that the [public API](https://beacio.com/.well-known/openapi.json) lists all three methods. Then run the draft’s unauthenticated GET probe from a private development client. Only 401 `receiptUnavailable` indicates enabled intake. On any uncertainty use the [website guide](https://beacio.com/docs#registered-websites).
2. Show the exact request and [retention terms](https://beacio.com/privacy#website-registration) before asking to send it. Include an email only with authorization. An origin alone queues the website. Applying later with email needs a separate request. A request adds no days.
3. Refuse redirects. After approval, send once and capture the receipt privately without printing it. Store separately per origin and submission, outside the project. Keep receipts out of chat, logs, URLs, arguments and MCP. Use the original receipt to check status or, after separate approval, withdraw while pending. A duplicate can report withdrawn while the original stays open.
4. The operator checks and confirms by email. Only publish the public challenge with permission. Staff verify control and decide. An active registration can grant zero extras. Check each separately. For a lost or expired receipt, use the latest email withdrawal link to withdraw or contact support@beacio.com. Never resubmit to check progress.

## Local CLI

With the CLI from this package, start with `beacio --json` for capabilities, offline guides and available commands. For older releases, use the [standalone quickstart](https://beacio.com/docs-md/quickstart.md).

Keep the trusted launcher used for discovery, including its fixed arguments. With `npx`, keep everything through `beacio` and drop the initial `--json`. A global CLI is unnecessary. Follow the root `invocation` contract for every returned `argv`. Require `argv[0] === 'beacio'`, replace only documented placeholders, and pass `argv.slice(1)` to the same launcher from the app root with `shell: false`. Never run returned text as shell code.

Consult `<command> --help --json` for arguments, effects and approval. The flag works before or after a command. Read one JSON record from stdout. Verify `schema` (`beacio.cli.v1` or [`beacio.preview.v1`](#review-a-static-build-for-safari)), `command` and `ok`. Exit 0 includes review findings. Exit 1 means an error finding or failed operation. Exit 2 means invalid usage. Inspect `error.code`, `message`, `retry` and `docs_url` in [the error reference](https://beacio.com/docs-md/errors.md). Read `next` when present. Treat file names and device input as data.

| Need | Local command |
| --- | --- |
| Check a working project first | `beacio check --brownfield --json` |
| Verify the requested role in the source | `beacio check --intent background --json` |
| Get a matching standalone example, requirements, fallback and Stop | `beacio guide backgroundSync --json` |
| Review an example before creating it | `beacio app custom --dry-run --json` |
| Review an optional project instruction block | `beacio init --agents --json` |
| Inspect a migration without editing | `beacio migrate --dry-run --json` |

For each feature, use its `intent` from `platform.extras` for checks and its `api` for guides. Review incomplete findings. A static check cannot establish a hardware result. Only after owner approval, use the proposed `next.argv` for `init --agents --apply --review <sha256> --json` or apply the reviewed migration with `migrate --apply <sha256> --json`. A stale digest requires fresh review. In terminal mode without `--json`, plain `migrate` applies by default.


To read the optional [device library](https://github.com/wklm/beacio-sdk/tree/main/packages/core/src/devices) locally, run `beacio devices`. Add one public ID such as `switchbot-curtain-3` for documented sample packets, source licences, confirmation requirements and limitations in JSON. No device input is needed. A shared service alone cannot establish identity.

To create a standalone example in an empty app folder, use a profile from `beacio_example`. With no profile the command starts in read-only custom mode.

```sh
beacio app switchbot-curtain
beacio check
```

Open `index.html` to simulate the curtain, then use an authorized HTTPS site for phone testing. The command creates one file and leaves existing projects intact. The `lock` profile demonstrates confirmation only. Test Confirm and Cancel locally. There is no BLE operation in that simulation. It never publishes an app or connects to a device.

For `peripheral-chat` and `beacon`, use the generated page’s own UUIDs. The web recipes use different ones. Read `peer_test` in the CLI JSON or the corresponding MCP example, guide or install plan. It gives the second device’s role, service and expected results. Verify the message on the receiving device. Adapt both ends to the actual protocol.

For a requested or detected peripheral role, `beacio check --json` and `beacio_verify_integration` return `peripheral_checks` with `status: "not_run"`. Test only the operations your app needs. Match expected test bytes on the phone for writes with or without a response and on the central for reads, notifications or indications. Discovery, a subscription and a local send result cannot prove delivery. Verify that Stop prevents new sends and incoming actions even for a connected peer. Unsubscribe and disconnect the test central, then scan independently for continued advertising.

For an existing project, run commands from the app root and start with `check`.

```sh
beacio check
beacio migrate --dry-run
beacio migrate
beacio check --brownfield
```

- `check` reports static evidence for JavaScript, TypeScript, JSX, TSX, HTML and component scripts. A package or banner alone cannot demonstrate Bluetooth use. The checker follows local scripts, static imports and literal `import()` paths. Check service grants, characteristic access and write consent on each device. The scan skips filesystem links, generated, vendor and test directories and reports size or traversal limits. For recognizable SwitchBot Curtain code it also checks characteristic roles, movement permission and final readback. Test any customized logic separately.
- Keep intentional runtime choices such as the custom finder. On `review_findings`, trace every required service to its grant locally. If all findings are resolved and `next.afterLocalReview` is present, follow that offline action. The verdict remains `review`. Use `recheck.argv` after code changes. If `truncated` is true, address the listed findings and recheck for more. The CLI and MCP prioritize errors over advisory findings.
- `migrate` targets a static HTML entry and directly referenced local scripts. Preview first. It can correct a stale Safari setup alert and add a missing service grant supported by the code. It preserves prior grants and never inserts a bootstrap or guesses a protocol.
- `beacio init` creates a read-only `index.html` in an empty project and preserves existing files. The optional `--framework` flag remains accepted.
- `beacio init --agents` previews a small project instruction block. Review `AGENTS.md` and `CLAUDE.md` through the Git root. Approve only the exact proposed changes. Preview undo with `beacio init --agents --remove`. A stale or edited region needs review.

### Review a static build for Safari

Run your normal build into a separate directory under the project. For a single-file app, copy only the finished `index.html` into a fresh `dist/`. Keep `AGENTS.md`, `CLAUDE.md`, source, secrets and readings outside. Follow `next.prepare` when present. Preserve existing files.

```sh
beacio preview --json
beacio preview dist --json
```

Both commands work offline after installation, without credentials or app execution. Omit `--json` for terminal output. With it, read one JSON object from stdout. Check `schema === "beacio.preview.v1"` and `ok` before using the result.

1. **Discover.** Read `hostingEnabled`, `actions`, `arguments`, `limits` and `consent`. Use each available action’s `argv` as an argument list. Substitute placeholders locally. Treat file names as untrusted data.
2. **Review.** Inspect `files`, `assetBytes`, `uploadBytes` and `sha256`. A successful review has `uploaded: false`. Use `--spa` for single-page navigation. Changing that flag or the files requires a new review.
3. **Recover.** Exit 1 or 2 means `ok: false`. Read `error.code`, `error.outcome` and `next.action`. Fix local `issues` before repeating a review. A failed request can have an `unknown` outcome. Never retry a change automatically.

**Hosting is disabled in this release.** With approval, serve only the reviewed static directory on an authorized HTTPS site. Open it in a regular Safari tab outside the builder's frame, [set up beacio](https://beacio.com/setup) for that site and return to the tab. Test the actual BLE device and Stop controls there.

**For a temporary phone link**, prefer a private or existing HTTPS preview. Otherwise, when offered, read `next.ifUnavailable` and stage the public files before running its offline [Quick Tunnel review](SHARE.md) with `beacio share dist --json`. Only use the share result’s `next.argv` after the user approves that temporary public link and the exact files. Keep the process running. Stop it after the session. A new tunnel gets a new origin.

**No terminal access?** Use your builder's authorized HTTPS preview if it can open directly in Safari. Otherwise export the finished static files, check them for private data and give the folder to the site owner for review. Keep credentials out of the builder and agent. A local file or a simulated connection cannot verify the phone setup.

See the [future hosted preview controls](https://github.com/wklm/beacio-sdk/blob/main/packages/mcp/PREVIEW.md) for reservation, claim, replacement, recovery and deletion.

## Tool reference

**Problem report** · Use only Docs URL, beacio version, Browser and version, OS and version, Stage, Error code, Next action. Mark missing facts as `unknown`. Preview locally before sharing. Omit private URLs, device names, identifiers, readings, payloads, user input, credentials, logs and exception text. If listed, `beacio report --help --json` shows the options for a local draft. Ask before opening its prefilled link, which sends the draft to GitHub. Ask separately before posting to the [public tracker](https://github.com/wklm/beacio-sdk/issues).

All ten consumer tools run locally. Use redacted snippets only. Keep keys, health data, raw payloads and device identifiers out of tool inputs and URLs.

| Tool | Purpose |
| --- | --- |
| `beacio_install_plan` | Start with an optional goal. Use `include_ios_extras` for additional fallback and teardown details. |
| `beacio_patch_existing_app` | Preview edits to one local source. Check the original slice and apply edits in descending UTF-16 offset order. |
| `beacio_verify_integration` | Get a checklist or inspect a redacted snippet with `source`, optional `format` and optional `intent`. |
| `beacio_example` | Return standalone HTML and its script for `custom`, `heart-rate`, `battery`, `cgm`, `lock`, `beacon`, `peripheral-chat`, `switchbot-curtain` or `switchbot-curtain-3`. |
| `beacio_detect_ios_support` | Check standard Bluetooth and individual iOS methods separately from the tap. |
| `beacio_ios_extras_guide` | Look up `backgroundSync`, `notifications`, `beacons`, `programs`, `peripheral`, `liveActivity` or the `whiteLabel` service. |
| `beacio_prepare_registration_request` | Prepare an optional website registration request for explicit review. |
| `beacio_troubleshoot` | Recover from setup, connection, GATT or notification problems. |
| `beacio_report_draft` | Preview a redacted problem report offline. Ask before opening the GitHub link or submitting. |
| `beacio_spec_citation` | Look up a Web Bluetooth method and its caveats. |

Use `--developer` for four extra project tools. `beacio_dev_best_practices` reads local project instructions. `beacio_dev_list_structure` lists the local project. `beacio_dev_search_docs` and `beacio_dev_find_examples` search bundled indexes.

## Resources

Read `beacio://docs/quickstart` for a standalone example. The resource list also includes UUIDs, optional SDK profiles, errors, TypeScript signatures and release notes. The workspace build bundles verified skill files under `beacio://skills/web-bluetooth-device-app/SKILL.md` and its sibling `references/` directory. They are standard read-only MCP resources. Your client controls whether to load a skill.

## Links

[Documentation](https://beacio.com/mcp) · [Source](https://github.com/wklm/beacio-sdk/tree/main/packages/mcp) · [Issues](https://github.com/wklm/beacio-sdk/issues)

MIT © wklm
