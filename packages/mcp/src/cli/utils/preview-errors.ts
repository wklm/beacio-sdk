import type { PreviewIssue } from '../../preview/format.js';

const uncertain = 'Check beacio preview status --project <id>. Match the project, revision and any uploaded SHA-256 to your approval. No automatic retry.';
export const hostingClosed = 'Hosting is disabled in this release. Use your own authorized HTTPS site for phone testing.';
const configAdvice = 'Run from the app project. Keep private settings outside it and the build. Use owned directories without shared write access, mode 0700 for previews and 0600 for regular files. Check beacio preview list.';

// Static strings only. CLI inputs, OS failures, remote text and error causes must
// never reach the JSON response. A lost reply can still mean an upload landed.
const problems = {
  invalid_arguments: ['not_sent', 'help', 'Invalid preview command. Run beacio preview --help for the exact syntax.'],
  invalid_project: ['not_sent', 'list', 'Use --project <id> with a public project ID from beacio preview list. Never pass a credential.'],
  missing_project: ['not_sent', 'list', 'No matching private project file (mode 0600). Run beacio preview list and verify the intended project.'],
  missing_claim: ['not_sent', 'contact_owner', 'Claim access is missing. Have the project owner request review from the original machine. Publishing access cannot request a claim.'],
  unsupported_platform: ['not_sent', 'review', 'Project access requires POSIX file ownership checks. Use macOS or Linux for project commands. Offline build review still works here.'],
  approval_required: ['not_sent', 'help', 'Ask for approval before reserving a new project. Only then add --confirm-new.'],
  reservation_unavailable: ['rejected', 'wait_for_capacity', 'No reservation was confirmed. Ask the operator to check available invitations. No paid fallback or automatic retry.'],
  reservation_unknown: ['unknown', 'list', 'Could not verify the reservation. No app files were uploaded. Check beacio preview list. Do not retry automatically.'],
  reservation_save_failed: ['unknown', 'list', 'A reservation was issued but local access could not be confirmed. No upload. Check beacio preview list. Do not retry automatically.'],
  invalid_build: ['not_sent', 'review', 'Fix the build and review it again. No upload attempted.'],
  digest_mismatch: ['not_sent', 'review', 'Digest mismatch. Review the current files and --spa setting again. No upload attempted.'],
  hosting_disabled: ['not_sent', 'authorized_https', hostingClosed],
  invalid_config: ['not_sent', 'contact_owner', configAdvice],
  project_mismatch: ['not_sent', 'list', 'Project mismatch. No request sent. Check beacio preview list and get approval for the intended project.'],
  private_credential: ['not_sent', 'review', 'Remove private credentials from the build. Review a new snapshot before publishing.'],
  access_denied: ['rejected', 'contact_owner', 'Access denied. Ask the project owner to check access.'],
  revision_conflict: ['rejected', 'status', 'Review the current state and revision with beacio preview status --project <id>. Get fresh approval.'],
  rate_limited: ['rejected', 'wait_then_status', 'Rate limited. Wait before retrying. ' + uncertain],
  request_rejected: ['rejected', 'status', uncertain],
  service_unavailable: ['unknown', 'wait_then_status', 'Service unavailable. A shared limit may have been reached. ' + uncertain],
  transport_failed: ['unknown', 'status', 'Could not confirm the preview request. ' + uncertain],
  invalid_receipt: ['unknown', 'status', 'Could not verify the preview response. ' + uncertain],
  internal_error: ['unknown', 'status', 'Could not complete the command. ' + uncertain],
} as const;

export type PreviewCode = keyof typeof problems;
export const previewErrorCodes = Object.keys(problems);

export class PreviewError extends Error {
  constructor(
    readonly code: PreviewCode,
    readonly httpStatus?: number,
    readonly issues?: ReadonlyArray<PreviewIssue>,
    readonly retryAfterSeconds?: number,
  ) {
    const prefix = httpStatus === undefined ? '' : `Preview request failed (HTTP ${httpStatus}). `;
    super(prefix + problems[code][2]);
  }

  details() {
    const [outcome, recovery] = problems[this.code];
    const uncertainReservation = this.code === 'reservation_unavailable' &&
      (this.httpStatus === 408 || !this.httpStatus || this.httpStatus >= 500 || this.httpStatus < 400);
    return {
      code: this.code, message: this.message, outcome: uncertainReservation ? 'unknown' : outcome,
      recovery: uncertainReservation ? 'list' : recovery,
      httpStatus: this.httpStatus, autoRetry: false,
      ...(this.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: this.retryAfterSeconds }),
    };
  }
}

export function previewHttpError(status: number, retryAfterSeconds?: number): PreviewError {
  if (status === 401 || status === 403) {return new PreviewError('access_denied', status);}
  if (status === 409 || status === 412) {return new PreviewError('revision_conflict', status);}
  if (status === 429) {return new PreviewError('rate_limited', status, undefined, retryAfterSeconds);}
  if (status >= 400 && status < 500 && status !== 408) {return new PreviewError('request_rejected', status);}
  return new PreviewError('service_unavailable', status, undefined, retryAfterSeconds);
}
