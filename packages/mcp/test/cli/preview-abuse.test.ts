import { expect, it, vi } from 'vitest';
import { previewHelpJson, previewReceiptJson } from '../../src/cli/utils/preview-json.js';
import type { PREVIEW_RELEASE } from '../../src/preview/release.js';

// Exercise the future handoff in isolation without enabling hosting or making a request.
vi.mock('../../src/preview/release.js', async (importOriginal) => {
  const actual = await importOriginal<{ PREVIEW_RELEASE: typeof PREVIEW_RELEASE }>();
  return { ...actual, PREVIEW_RELEASE: { ...actual.PREVIEW_RELEASE, enabled: true } };
});

it('provides a separate no-account abuse link with a verified upload and after takedown', () => {
  const id = 'a'.repeat(32);
  const url = 'https://' + id + '.apps.example/';
  const live = previewReceiptJson('publish', {
    id, url, revision: 1, state: 'preview', sha256: 'b'.repeat(64), expiresAt: '2100-01-01T00:00:00.000Z',
  });
  expect(live).toMatchObject({
    hostingEnabled: true, live: true, shareable: true, url,
    reportAbuse: {
      helpUrl: 'https://control.example/abuse', accountRequired: false,
      method: 'manual_email', submitted: false, message: expect.stringContaining('verified app link'),
    },
  });
  expect(JSON.stringify(live.reportAbuse)).not.toContain(id);
  expect(previewHelpJson().reportAbuse).toEqual(live.reportAbuse);
  for (const state of ['deleted', 'suspended', 'expired'] as const) {
    const retired = previewReceiptJson('status', {
      id, url, revision: 2, state, sha256: null, expiresAt: state === 'expired' ? '2000-01-01T00:00:00Z' : null,
    });
    expect(retired).toMatchObject({ live: false, shareable: false, reportAbuse: live.reportAbuse });
    expect(retired).not.toHaveProperty('url');
    expect(JSON.stringify(retired)).not.toContain(url);
  }
});
