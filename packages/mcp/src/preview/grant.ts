// Shared by the Worker and CLI. Only the one-time private reservation response
// carries both grants. Neither belongs in a public receipt or a JSON document.
export type PreviewAuthority = 'publish' | 'claim';
export const grantVersion = 'beacio.preview.grant.v1';
export const embeddedPreviewKey = /beacio_(?:publish|claim)_[0-9a-f]{64}/;

export function validPreviewKey(value: string, authority: PreviewAuthority) {
  const prefix = 'beacio_' + authority + '_';
  return value.startsWith(prefix) && /^[a-f0-9]{64}$/.test(value.slice(prefix.length));
}

// Check the complete bundle for leaks across file and header boundaries.
// The role prefix catches either new key without loading the other one.
export function containsPreviewKey(bytes: Uint8Array, publishKey: string): boolean {
  const decoder = new TextDecoder();
  const chunk = 64 * 1024;
  const overlap = 'beacio_publish_'.length + 64;
  for (let start = 0; start < bytes.length; start += chunk) {
    const text = decoder.decode(bytes.subarray(start, start + chunk + overlap));
    if (text.includes(publishKey) || embeddedPreviewKey.test(text)) {return true;}
  }
  return false;
}

/** Fixed order, UTF-8, no extra fields. Never include a bad value in an error. */
export function decodePreviewGrant(body: string) {
  const lines = body.split('\n');
  const [version, id, expiresAt, token, claimToken] = lines;
  if (lines.length !== 5 || version !== grantVersion || !/^[a-f0-9]{32}$/.test(id) ||
      expiresAt.length !== 24 || !Number.isFinite(Date.parse(expiresAt)) ||
      new Date(expiresAt).toISOString() !== expiresAt ||
      !validPreviewKey(token, 'publish') || !validPreviewKey(claimToken, 'claim') ||
      token.slice(-64) === claimToken.slice(-64)) {
    throw new Error('Invalid reservation grant');
  }
  return { id, expiresAt, token, claimToken };
}
