# Preview controls for a future enabled release

[Review a static build for Safari](README.md#review-a-static-build-for-safari)

**CLI availability** · Keep your CLI or MCP version (`beacio-mcp` → `beacio`) even if bundled examples use an older one. For a new setup, check `npx --yes --package=@beacio/mcp@2.2.4 beacio --help` and list commands with `npx --yes --package=@beacio/mcp@2.2.4 beacio --json`. Reuse the launcher through `beacio`.

If `preview` is listed, run `beacio preview --json` with that same launcher. While `hostingEnabled` is false, use offline review and an [authorized HTTPS handoff](SHARE.md). Stop before reserving a project.

Use the finished output directory inside the project. For a single-file app, copy only `index.html` into a new `dist/` directory. Leave project instructions, source, secrets and readings outside. Prefer a private or existing approved HTTPS preview. If none is available, check for `next.ifUnavailable`. Follow its `prepare` guidance before running the offline share review in `argv`. That review starts no server. Ask separately for permission to make those files temporarily public. If sharing is unsuitable, return the private bundle and report phone access as blocked.

A preview would be public. Anyone with the URL or QR code could read every uploaded asset. Review the files yourself. The checks cannot detect all secrets, personal data or device readings. Keep them out of the build. Local data and device programs can survive expiry or deletion. Avoid persistent registrations until people can stop them independently of the page.

The proposed service runs only on Cloudflare Free. If shared limits are reached, requests can fail. Check capacity with the operator before retrying. Under [Cloudflare’s terms](https://www.cloudflare.com/terms/), a Free site cannot collect or process credit card details. Never store or transmit protected health information through this host. Keep readings on the phone or choose another approved HTTPS host. These limits apply to hosting, regardless of which BLE device or protocol the app uses.

1. **Choose the project.** Run `beacio preview list --json` to get public IDs with saved publishing access offline. For a new project, ask first. With approval, `beacio preview reserve --confirm-new --json` requests one of the operator’s limited invitations without an account or app upload. Save the returned `project` ID. The reservation expires in 24 hours.
2. **Plan.** Run `beacio preview plan dist --project <id> --json` with the reviewed directory and the same optional `--spa`. This checks local files and reads the project’s status. Compare the candidate `sha256` with any existing `liveSha256`. If `canPublish` is false, follow `next.action` and stop.
3. **Request publication approval.** Show the files and `next.approval` to the owner. Confirm the action, project, revision, digest and navigation mode. Only then run `next.argv`. Substitute the reviewed directory if its private path was omitted. A replacement keeps the same origin. The preview expires 24 hours after the first upload. Updating it or requesting review preserves that deadline.
4. **Verify.** Only a verified, live publication or replacement returns `shareable: true`, the public `url` and its text `qr` together. Open the link in Safari or display the QR using a fixed-width font. The terminal command `beacio preview status --project <id>` can also display a QR. Verify the approval again after any status read. Give recipients the separate `reportAbuse.helpUrl` alongside the verified link or QR code. Check the phone for saved data and active registrations after retirement.

| Separate action after approval | Local command |
| --- | --- |
| Request operator review and pause updates | `beacio preview claim --confirm <revision> --project <id> --json` |
| Delete permanently and retire the origin | `beacio preview delete --confirm <revision> --project <id> --json` |

For a claim, show the owner the project, live digest, revision and expiry from `beacio preview status --project <id> --json`. Ask separately for permission to freeze that revision for operator review. Only a live `preview` can enter `pending`. A request pauses updates and keeps the original deadline. Check status again for the decision. Staff acceptance changes the state to `claimed`, clears expiry and keeps the files and origin. Declining returns the project to `preview` with its original deadline. Website registration is a separate process for a production origin.

## Website registration

A URL or QR alone cannot prove a hosted app is permanent. When hosting is enabled, ask the owner before running `beacio preview status --project <id> --json` privately. Require a successful response with the expected project and exact live URL, `state: "claimed"`, `live: true` and `expiresAt: null`. A temporary preview or pending claim cannot qualify. Stop if the result is uncertain. Keep hosting grants out of chat, MCP and support requests.

The local registration tool rejects hosted URLs because it cannot confirm hosting status. For a verified permanent origin, follow the [website guide](https://beacio.com/docs#registered-websites) and its separately gated HTTP instructions. Confirm by email and arrange a manual authority check with staff. Hosted builds exclude hidden files and the operator lacks DNS control. Claiming an app grants no website pass or extra trial days.

## Report preview abuse

In an enabled release, the control site would serve a public help page at `/abuse`. Find `reportAbuse.helpUrl` with `beacio preview --json` even without a project. The app’s HTTP `Link` header identifies it with `rel="help"`. After takedown, use the same link from the handoff, the unavailable page or a status receipt. The help page needs no beacio account and sends no report. Let recipients choose whether to send email themselves.

To report a harmful preview voluntarily, email [support@beacio.com](mailto:support@beacio.com) with only the app origin (`https://` and host name). Leave out paths, query strings, fragments, credentials, personal details, screenshots, device IDs and readings. Email shares your sender address with support.

## Recovery

The machine-readable `limits` include up to six successful builds per project in a rolling hour and up to 128 MiB of asset responses per project per UTC hour. Capacity is shared and may run out sooner. Replacing a build or claiming it preserves usage. Offline review consumes no hosting capacity.

Never replay a change automatically. A `429` or `503` can include `error.retryAfterSeconds`. Wait at least that long before a network check. Follow `next.action` and use the read command in `next.argv` when available.

- After a lost reservation reply, check the local list. A new reservation needs fresh approval and available capacity.
- After an uncertain upload or claim, compare the status project, expected new revision and live digest with the approval. Another operation may have won the same revision. Stop on any mismatch and check with the owner. A `pending` claim needs staff review.
- Revisions and claims keep the same website trial. Expiry, deletion and suspension permanently retire the origin and stop new website passes. An existing pass can remain valid. Check the phone for saved data and stop active registrations separately.

## Private access

On macOS and Linux, the CLI receives two independent grants once and saves them under `~/.config/beacio/previews/`. The host retains only hashes and cannot recover either grant. Keep these owner-only files (mode `0600`) in their private directory (`0700`), outside the project and build. Never read credentials into a prompt, MCP, JSON, command arguments, logs, URLs or a QR code. Both files are accessible to the same local user. The CLI relies on the agent to obtain human approval before each change.

| Local file | Permitted actions | If missing |
| --- | --- | --- |
| `<id>.publish` | Status, plan, first upload, replacement and deletion | Check the original machine with the owner. A claim file cannot restore publishing access. |
| `<id>.claim` | Request review of one approved revision | On `missing_claim`, ask the owner to request review on the original machine. Publishing access still works. |

Legacy JSON settings grant only publishing access. Plain `status` without `--project` reads only the legacy single-project file. Offline build review works without either grant.

```mermaid
flowchart LR
  Build -->|offline| Review
  Review -->|hosting disabled| Handoff[Approved HTTPS site or exported directory]
  Handoff -->|No host and eligible files| Offline[Review a temporary share offline]
  Review -->|Restricted fields| Restricted[Keep private or use a host that permits the fields]
  Offline -->|Restricted at review or launch| Restricted
  Offline -->|Exact files and temporary session approved| Temporary[Verify the temporary HTTPS link]
  Offline -->|Declined| Private[Keep the bundle private]
  Review -->|Hosting enabled and eligible files| List
  List -->|saved project| Plan
  List -->|new project approved| Reserve --> Plan
  Plan -->|operator review pending| Wait
  Plan -->|exact upload approved| Publish
  Publish -->|verified live receipt| Safari[URL and QR for Safari]
  Publish -->|uncertain result| Status
  Status -->|project, revision and digest match| Safari
  Status -->|different build| Plan
  Status -->|expired, suspended or deleted| Unavailable[No app link]
  Safari --> Help[Separate abuse reporting instructions]
  Unavailable --> Help
```
