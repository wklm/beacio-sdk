import { afterEach, describe, expect, it, vi } from 'vitest';
import { ALL_TOOLS, filterTools } from '../src/tool-registry.js';

const name = 'beacio_prepare_registration_request';
const tool = filterTools(ALL_TOOLS, {
  mode: 'consumer', readOnly: true, localOnly: true, experimentalTools: [],
}).find((entry) => entry.name === name)!;
const origin = 'https://app.example:8443';

afterEach(() => vi.unstubAllGlobals());

describe(name, () => {
  it('prepares an origin-only request without contacting the service', () => {
    const fetch = vi.fn(() => { throw new Error('unexpected network request'); });
    vi.stubGlobal('fetch', fetch);
    expect(tool.run({ origin: 'HTTPS://APP.EXAMPLE:08443/' })).toMatchObject({
      request: {
        url: 'https://api.beacio.com/v1/registration-requests', method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: { origin },
      },
      intake: {
        status: 'unverified', sent: false, requiresOperatorApproval: true,
        check: 'https://beacio.com/.well-known/openapi.json', fallback: 'https://beacio.com/docs#registered-websites',
        probe: {
          method: 'GET', url: 'https://api.beacio.com/v1/registration-requests',
          authorization: false, allowRedirects: false, enabled: { status: 401, error: 'receiptUnavailable' },
        },
      },
      next_step: expect.stringMatching(/intake is open.*paused.*docs#registered-websites.*explicit operator approval/),
      confirmation: expect.stringMatching(/without sending email.*separate request.*own receipt/),
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps an expressly supplied mailbox as JSON data', () => {
    const email = "o'connor+devices@example.org";
    expect(tool.run({ origin, email })).toMatchObject({
      request: { body: { origin, email } }, confirmation: expect.stringContaining('presses Confirm'),
    });
  });

  it('prepares exact client attribution and private receipt actions with separate approval for withdrawal', () => {
    const client = { name: 'Local Agent', version: '2.1.0' };
    const url = 'https://api.beacio.com/v1/registration-requests';
    expect(tool.run({ origin, client })).toMatchObject({
      request: { body: { origin, client } },
      receipt: {
        authorization: 'Bearer', storage: expect.stringContaining('Refuse redirects'),
        status: { method: 'GET', url },
        withdraw: {
          method: 'DELETE', url, pendingOnly: true, requiresOperatorApproval: true,
          appliesTo: 'thisReceiptOnly',
        },
        recovery: expect.stringMatching(/original.*withdrawal link.*support@beacio\.com/),
        interpretation: expect.stringMatching(/active.*registry.*extra/),
      },
    });
    for (const extra of [{ client: { ...client, version: 'bad input' } }, { receipt: 'a'.repeat(64) }]) {
      expect(() => tool.run({ origin, ...extra })).toThrow();
    }
  });

  it.each(['a@example.org\nb@example.org', 'a@example.org,b@example.org', ' a@example.org',
    '.bad@example.org', 'a@bad_.org', 'a@example.123', 'a@example.0x99', `${'a'.repeat(65)}@example.org`, ''])('rejects invalid email %s', (email) => {
    expect(() => tool.run({ origin, email })).toThrow();
  });

  it('requires an authorized private hosting status check and staff verification for a retained app', () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const project = 'a'.repeat(32);
    const hosted = 'https://' + project + '.apps.example/';
    expect(() => tool.run({ origin: hosted })).toThrow(/permission.*preview status.*claimed.*expiresAt.*staff/);
    expect(() => tool.run({ origin: hosted, state: 'claimed', expiresAt: null })).toThrow();
    expect(() => tool.run({ origin: 'https://session.trycloudflare.com' })).toThrow(/temporary/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['https://session.trycloudflare.com', 'https://temp.apps.example', 'https://preview.example/path', 'https://preview.example/.', 'https://preview.example?',
    'https://user@preview.example', 'https://127.0.0.1', 'https://[::1]', 'https://app.localhost',
    'http://example.org', 'https://ex%61mple.org'])('rejects ineligible origin %s', (invalid) => {
    expect(() => tool.run({ origin: invalid })).toThrow();
  });
});
