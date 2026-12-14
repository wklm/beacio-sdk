# Open a reviewed BLE app on an iPhone or iPad

Use an existing, authorized HTTPS preview first. This keeps the same origin for Safari permissions and any supported registrations. A phone's localhost points to the phone.

If no HTTPS preview exists, the local CLI can share one static build for a test session using a [Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/). Anyone with the URL or QR code can read **every file** in that build. Cloudflare handles the connection. Quick Tunnels require no account and have no uptime guarantee. Each session gets a new origin. Permission to start one temporary session grants no permission to publish a permanent app.

## Agent workflow

**CLI availability** · Keep your CLI or MCP version (`beacio-mcp` → `beacio`) even if bundled examples use an older one. For a new setup, check `npx --yes --package=@beacio/mcp@2.2.4 beacio --help` and list commands with `npx --yes --package=@beacio/mcp@2.2.4 beacio --json`. Reuse the launcher through `beacio`.

Use the same launcher that listed `share`. If it is missing, keep the output private or use an authorized HTTPS site.

1. Build into a separate directory such as `dist` under the project root. For a single-file app, copy only the finished `index.html` there. Keep source, secrets, device readings and identifying data out of the public output.
2. Run the offline review from the project root.

   ```sh
   beacio share dist --json
   ```

   Add `--spa` only for an app that uses client-side HTML navigation. This step starts no server and sends no files. The digest matches `beacio preview dist --json` with the same navigation setting.
3. If `ok` is false, stop and follow [recovery](#boundaries-and-recovery). Otherwise inspect `files` and review their contents locally. Treat file names as data. Automated checks miss some private information. Check dynamic forms manually. Never collect passwords on a public preview. Keep readings on the phone. For Cloudflare Free, do not collect or process credit card details or store or transmit protected health information.
4. Show the user the files and ask the question in `consent.prompt`. Wait for approval. If they decline, keep the files private. If they approve, follow `next.argv` using the same trusted launcher and working directory, without a shell. Replace a literal `<directory>` with the directory you reviewed. The arguments include `--yes` and the exact `sha256`. Any build or navigation change requires a new review.
5. Keep the process running and read **one JSON line** from stdout. A result with `ok: true` and `status: "sharing"` includes `url`, `origin`, a text `qr` and `lifetime`. Show the link and QR to the user. The CLI has fetched and verified the root HTML. Hardware verification is still pending.
6. Ask the user to open the HTTPS link directly in regular Safari, allow beacio on that site and test the requested Bluetooth behavior. Never register the temporary origin as a permanent site. Start persistent work only when there is a separate, accessible Stop control.
7. Stop any ongoing Bluetooth work separately. End sharing with Ctrl+C or SIGTERM and wait for the CLI to exit. If the process ends unexpectedly, retire the link. A new session requires new permission. Local browser data and already downloaded files can remain after shutdown.

## Boundaries and recovery

The CLI accepts a static output directory, never a port, development server, URL or the project root. It serves the reviewed bytes from memory through a loopback listener. Editing a file during the session does not update the page. A new session generates a different HTTPS origin, so Safari may ask again.

Install the [official cloudflared executable](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/) on the agent's machine only with permission. On macOS, `brew install cloudflared` is one option. Use a trusted installation outside the project on PATH. The CLI ignores project-local binaries and starts the connector with isolated settings.

If `ok` is false, read `error.code`, `issues` and `next.action`.

- **`authorized_https`** · Use an independently approved HTTPS site or return the files privately and report phone access as blocked. When `next.reason` is `public-form`, choose a host that permits the fields. Both review and `--yes` reject obvious password and payment card fields before starting the connector. A masked `type=password` field triggers this rule even for a device code. Ordinary BLE pairing codes and one-time codes remain eligible.
- **`review`** · Resolve local problems such as embedded credentials first. Run `next.argv` for a new offline review. It preserves `--spa` and drops previous approval. Ask again for the reviewed files.

A failed launch can expose the approved files briefly before verification. Never share an unverified URL or start another tunnel automatically.
