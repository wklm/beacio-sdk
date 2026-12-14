import { z } from 'zod';
import { PREVIEW_RELEASE } from '../preview/release.js';
import { docsUrl, ToolInputError } from './_common.js';

const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const dotAtom = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i;

function isDomain(host: string): boolean {
  const labels = host.split('.');
  return host.length <= 253 && labels.length >= 2 && labels.every((label) => dnsLabel.test(label)) &&
    !/\.(?:[0-9]+|0x[0-9a-f]*)$/i.test(host);
}

function isMailbox(email: string): boolean {
  const [local, domain, extra] = email.split('@');
  return extra === undefined && local.length <= 64 && dotAtom.test(local) &&
    domain !== undefined && isDomain(domain);
}

const client = z.strictObject({
  name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._ -]{0,63}$/),
  version: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._+-]{0,31}$/),
}).describe('Optional self-reported coding tool name and version. Never provide a user name, device ID or credential.');

export const registrationRequestSchema = z.strictObject({
  client: client.optional(),
  origin: z.string().describe('The operator’s stable production HTTPS origin with DNS host and optional port. Exclude temporary previews.'),
  email: z.string().max(254).refine(isMailbox, 'Expected one email address').optional().describe(
    'Only an address the website operator authorized for a beacio confirmation email. Omit otherwise.',
  ),
});

/** The service’s typed HTTPS origin rules also allow an empty path and default port. */
function registrationOrigin(input: string): string {
  const parts = /^https:\/\/([a-z0-9.-]+)(?::([0-9]*))?\/?$/i.exec(input);
  if (parts) {
    const host = parts[1].toLowerCase();
    if (host === PREVIEW_RELEASE.appsDomain || host.endsWith('.' + PREVIEW_RELEASE.appsDomain)) {
      throw new ToolInputError('invalid_origin',
        'A hosted URL alone cannot establish permanence. If hosting is enabled, get owner permission for a private beacio preview status --project <id> --json check. Require the expected project and exact URL, state claimed, live true and expiresAt null. Only then follow https://beacio.com/docs#registered-websites for manual verification with staff. Keep grants private.');
    }
    if (host === 'trycloudflare.com' || host.endsWith('.trycloudflare.com')) {
      throw new ToolInputError('invalid_origin', 'Use the stable production origin. A temporary link gets its own website pass.');
    }
    const port = parts[2] ? Number(parts[2]) : 443;
    if (isDomain(host) && !host.endsWith('.localhost') && port > 0 && port <= 65_535) {
      return `https://${host}${port === 443 ? '' : `:${port}`}`;
    }
  }
  throw new ToolInputError('invalid_origin', 'Use the exact HTTPS origin with a DNS hostname and optional port.');
}

const endpoint = 'https://api.beacio.com/v1/registration-requests';
const probe = {
  method: 'GET', url: endpoint, authorization: false, allowRedirects: false,
  enabled: { status: 401, error: 'receiptUnavailable' },
} as const;
const receipt = {
  status: { method: 'GET', url: endpoint },
  withdraw: {
    method: 'DELETE', url: endpoint, requiresOperatorApproval: true, pendingOnly: true,
    appliesTo: 'thisReceiptOnly',
  },
  authorization: 'Bearer',
  storage: 'Capture the receipt without printing it. Store privately outside the project with the exact origin and submission. Keep it out of MCP, chat, logs, URLs and command arguments. Use only the Authorization header at this exact URL. Refuse redirects.',
  proof: 'After mailbox confirmation only the public proof.challenge may be placed in /.well-known/beacio-registration on the exact origin or a TXT record at _beacio-registration.<host>. Ask first. Otherwise arrange manual verification with staff. Check proof.expiresAt in UTC seconds.',
  interpretation: 'HTTP 202 adds no days and grants no access. Staff can start review before mailbox confirmation. Report withdrawn only for this receipt. A duplicate can say withdrawn while an earlier request remains open. On active, report registry status until activeUntil in UTC seconds. A new pass can grant zero extras. Check each separately.',
  recovery: 'Never resubmit to check progress. Keep the original receipt. A duplicate cannot read or withdraw the original. An unconfirmed receipt expires after seven days. If missing or expired, use the latest email withdrawal link or contact support@beacio.com. Respect Retry-After. Stop on registrationClosed.',
} as const;

export const registrationOutput = z.object({
  request: z.object({
    method: z.literal('POST'), url: z.literal(endpoint),
    headers: z.object({ 'Content-Type': z.literal('application/json') }),
    body: z.object({ origin: z.url(), email: z.string().optional(), client: client.optional() }),
  }),
  intake: z.object({
    status: z.literal('unverified'), sent: z.literal(false), requiresOperatorApproval: z.literal(true),
    check: z.url(), fallback: z.url(),
    probe: z.object({
      method: z.literal('GET'), url: z.literal(endpoint), authorization: z.literal(false),
      allowRedirects: z.literal(false),
      enabled: z.object({ status: z.literal(401), error: z.literal('receiptUnavailable') }),
    }),
  }),
  receipt: z.object({
    status: z.object({ method: z.literal('GET'), url: z.literal(endpoint) }),
    withdraw: z.object({
      method: z.literal('DELETE'), url: z.literal(endpoint), requiresOperatorApproval: z.literal(true), pendingOnly: z.literal(true),
      appliesTo: z.literal('thisReceiptOnly'),
    }),
    authorization: z.literal('Bearer'), storage: z.string(), proof: z.string(), recovery: z.string(), interpretation: z.string(),
  }),
  next_step: z.string(), confirmation: z.string(), privacy: z.string(), source_url: z.url(),
});

export const prepareRegistrationRequestTool = {
  name: 'beacio_prepare_registration_request',
  title: 'Prepare a website registration request',
  description: 'Draft a request locally for the operator’s stable production origin using the four iOS extras. First use needs no form. Verify open intake and operator approval before sending. Never supply a receipt or a temporary preview.',
  run(input: z.infer<typeof registrationRequestSchema>): z.infer<typeof registrationOutput> {
    const origin = registrationOrigin(input.origin);
    return {
      request: {
        method: 'POST', url: endpoint, headers: { 'Content-Type': 'application/json' },
        body: { origin, ...(input.email ? { email: input.email } : {}), ...(input.client ? { client: input.client } : {}) },
      },
      intake: {
        status: 'unverified', sent: false, requiresOperatorApproval: true, probe,
        check: 'https://beacio.com/.well-known/openapi.json',
        fallback: 'https://beacio.com/docs#registered-websites',
      },
      receipt,
      next_step: 'Verify the public API lists all three methods, then check intake is open with the unauthenticated probe. Require its exact status and error. If unavailable, paused or uncertain, keep the draft and use https://beacio.com/docs#registered-websites. Show the exact request and retention terms first. Send once after explicit operator approval with a private development client.',
      confirmation: input.email === undefined
        ? 'An origin alone queues the website without sending email. Approval needs a separate request with an authorized email and its own receipt. Ask again before sending.'
        : 'The operator checks the website and client in the email and presses Confirm. Both links last one hour. For missing mail or expired proof, contact support or ask permission to request fresh links after the 24-hour cooldown. Keep the original receipt. Staff verify control and decide.',
      privacy: 'Tell the operator before sending that beacio keeps request, confirmation, proof and withdrawal records without a time limit. https://beacio.com/privacy#website-registration',
      source_url: docsUrl('/premium.md'),
    };
  },
};
