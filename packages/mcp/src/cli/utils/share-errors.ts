export const installConnector = 'Install the official cloudflared executable outside the project. On macOS use brew install cloudflared. Other systems · https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/';

const messages = {
  invalid_arguments: 'Choose a finished static output directory inside the project. No ports, URLs, project roots or extra flags. Run beacio share --help.',
  invalid_build: 'Keep this build private. Fix the static output and review again with beacio preview <directory> --json.',
  digest_mismatch: 'The files or --spa setting differ from the approved digest. Review the current build and ask again.',
  cloudflared_missing: installConnector,
  startup_timeout: 'The tunnel did not become ready in time. Keep the bundle private and check connectivity before a new review.',
  connector_failed: 'The temporary connector stopped or did not report a valid Quick Tunnel. Check the installed cloudflared version.',
  verification_failed: 'Could not verify the exact reviewed HTML at the announced HTTPS origin. The connector was stopped.',
  cancelled: 'Temporary sharing was cancelled.',
  local_error: 'Could not prepare a private snapshot or loopback listener. Check the local files and permissions.',
} as const;

export type ShareCode = keyof typeof messages;
export const shareCodes = Object.keys(messages);

export class ShareError extends Error {
  constructor(readonly code: ShareCode, readonly exposurePossible = false) {
    super(messages[code]);
  }
}
