import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const publishAccess = 'beacio_publish_' + 'c'.repeat(64);
export const claimAccess = 'beacio_claim_' + 'e'.repeat(64);

// Independent fixture for the local owner file, including its endpoint binding.
export async function provideClaim(home: string, id: string) {
  const slots = join(home, '.config/beacio/previews');
  await mkdir(slots, { recursive: true, mode: 0o700 });
  const lines = ['beacio.preview.grant.v1', 'https://control.example', 'apps.example', id, claimAccess];
  await writeFile(join(slots, id + '.claim'), lines.join('\n'), { mode: 0o600 });
}

export function grantResponse(id: string, changes: Record<string, unknown> = {}) {
  const lines = {
    version: 'beacio.preview.grant.v1', id, expiresAt: '2100-01-01T00:00:00.000Z',
    token: publishAccess, claimToken: claimAccess, ...changes,
  };
  return new Response(Object.values(lines).join('\n'), {
    status: 201, headers: { 'Content-Type': 'application/octet-stream' },
  });
}
