import { z } from 'zod';
import { containsPreviewKey, decodePreviewGrant, validPreviewKey } from '../../preview/grant.js';
import { PREVIEW_RELEASE, prepareReservation } from './preview-config.js';
import type { PreviewConfig } from './preview-config.js';
import { PreviewError, previewHttpError } from './preview-errors.js';

export const previewDigest = z.string().regex(/^[a-f0-9]{64}$/);

const receipt = z.strictObject({
  id: z.string(),
  url: z.string(),
  sha256: previewDigest.nullable(),
  revision: z.int().nonnegative(),
  state: z.enum(['reserved', 'preview', 'pending', 'claimed', 'deleted', 'expired', 'suspended']),
  expiresAt: z.iso.datetime({ offset: true }).refine(date => Number.isFinite(Date.parse(date))).nullable(),
});
export type PreviewReceipt = z.infer<typeof receipt>;

export type PublishApproval = { project: string; digest: string; revision?: number };

export type PreviewAction =
  | { kind: 'status'; project?: string }
  | { kind: 'delete' | 'claim'; project: string; revision: number }
  | ({ kind: 'publish'; body: Uint8Array<ArrayBuffer> } & PublishApproval);

export type PreviewTransport = (url: string, init: RequestInit) => Promise<Response>;

const methods = { status: 'GET', publish: 'PUT', claim: 'POST', delete: 'DELETE' };

// A control response is small. Never render remote text, errors or arbitrary metadata.
async function readBody(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) {throw new Error('Empty receipt');}
  const chunks: Array<Uint8Array> = [];
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) {break;}
      size += chunk.value.length;
      if (size > 4096) {throw new Error('Oversized receipt');}
      chunks.push(chunk.value);
    }
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks));
  } finally {
    await reader.cancel();
  }
}

// Only pass a bounded delay in seconds to the agent, never the header text.
function waitSeconds(response: Response) {
  if (response.status !== 429 && response.status !== 503) {return;}
  const delay = response.headers.get('Retry-After');
  if (delay !== null && /^(?:0|[1-9]\d{0,4})$/.test(delay) && Number(delay) <= 86_400) {
    return Number(delay);
  }
}

export function liveState(state: PreviewReceipt['state']): boolean {
  return state === 'preview' || state === 'pending' || state === 'claimed';
}

function validResult(action: PreviewAction, result: PreviewReceipt): boolean {
  const { state, revision, expiresAt, sha256 } = result;
  const noExpiry = state === 'claimed' || state === 'deleted' || state === 'suspended';
  if (noExpiry !== (expiresAt === null) || liveState(state) !== (sha256 !== null) ||
      (state === 'reserved' && revision !== 0) || (liveState(state) && revision === 0)) {return false;}
  if (action.kind === 'status') {return true;}
  if (revision !== (action.revision ?? 0) + 1) {return false;}
  if (action.kind === 'publish') {
    return action.digest === sha256 && (state === 'preview' || (action.revision !== undefined && state === 'claimed'));
  }
  return action.kind === 'claim' ? state === 'pending' : state === 'deleted';
}

export async function previewRequest(
  config: PreviewConfig,
  action: PreviewAction,
  transport: PreviewTransport,
): Promise<PreviewReceipt> {
  // The owner file may have switched projects after status. Never substitute
  // its new target for the project the user approved, even at the same revision.
  if ((action.kind !== 'status' || action.project !== undefined) && action.project !== config.id) {
    throw new PreviewError('project_mismatch');
  }
  const required = action.kind === 'claim' ? 'claim' : 'publish';
  const legacy = required === 'publish' && /^[a-f0-9]{64}$/.test(config.token);
  if (config.authority !== required || (!legacy && !validPreviewKey(config.token, required))) {
    throw new PreviewError('invalid_config');
  }
  const endpoint = config.apiOrigin + '/v1/apps/' + config.id + (action.kind === 'claim' ? '/claim' : '');
  const headers = new Headers({ Authorization: 'Bearer ' + config.token });
  const init: RequestInit = {
    method: methods[action.kind], headers, redirect: 'error', credentials: 'omit',
    cache: 'no-store', signal: AbortSignal.timeout(30_000),
  };
  if (action.kind !== 'status' && action.revision !== undefined) {
    headers.set('If-Match', `"${action.revision}"`);
  }
  if (action.kind === 'publish') {
    // The local review needs no config. Also check the approved snapshot
    // against this project's private value before it can leave the machine.
    if (containsPreviewKey(action.body, config.token) || action.digest === config.token.slice(-64)) {
      throw new PreviewError('private_credential');
    }
    headers.set('Content-Type', 'application/octet-stream');
    headers.set('X-Beacio-SHA256', action.digest);
    if (action.revision === undefined) {headers.set('If-None-Match', '*');}
    init.body = action.body;
  }

  let response: Response;
  try {
    response = await transport(endpoint, init);
  } catch {
    throw new PreviewError('transport_failed');
  }
  if (response.status !== 200 && response.status !== 201) {
    throw previewHttpError(response.status, waitSeconds(response));
  }
  try {
    if (response.redirected || (response.url && response.url !== endpoint)) {
      throw new Error('Unexpected endpoint');
    }
    const result = receipt.parse(JSON.parse(await readBody(response)));
    if (result.id !== config.id || result.sha256 === config.token.slice(-64) ||
        result.url !== `https://${config.id}.${config.appsDomain}/` ||
        !validResult(action, result)) {
      throw new Error('Unexpected receipt');
    }
    return result;
  } catch {
    throw new PreviewError('invalid_receipt');
  }
}

export type Reservation = { project: string; revision: 0; expiresAt: string };

/** A reservation sends no app data. Keep the private grant inside the CLI,
 * even when a response is malformed, late or impossible to save. */
export async function reservePreview(transport: PreviewTransport): Promise<Reservation> {
  const save = await prepareReservation();
  const endpoint = PREVIEW_RELEASE.apiOrigin + '/v1/reservations';
  let response: Response;
  try {
    response = await transport(endpoint, {
      method: 'POST', headers: new Headers(), credentials: 'omit', cache: 'no-store', redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new PreviewError('reservation_unknown');
  }
  if (response.status !== 201) {
    throw new PreviewError('reservation_unavailable', response.status, undefined, waitSeconds(response));
  }
  let grant;
  try {
    const type = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
    if (response.redirected || (response.url && response.url !== endpoint) || type !== 'application/octet-stream') {
      throw new PreviewError('reservation_unknown');
    }
    grant = decodePreviewGrant(await readBody(response));
    if (Date.parse(grant.expiresAt) <= Date.now()) {throw new PreviewError('reservation_unknown');}
  } catch {
    throw new PreviewError('reservation_unknown');
  }
  await save(grant.id, grant.token, grant.claimToken);
  return { project: grant.id, revision: 0, expiresAt: grant.expiresAt };
}
