import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { ATTRIBUTION_REGEX, generateAttributionToken } from '../src/attribution.js';

// PR-REVIEW.md §3 M3: import the REAL deployed Worker validator instead of a
// hardcoded local copy when available (source repo). In the public-sdk mirror
// tree (where cloudflare/ is not mirrored), fall back to the Worker regex's
// beacio_ token shape (the one documented in src/attribution.ts).
const REPO_ROOT = resolve(import.meta.filename, '../../../..');
const WORKER_ATTRIBUTION_PATH = resolve(REPO_ROOT, 'cloudflare/shared/attribution.ts');

const WORKER_REGEX: RegExp = await (async () => {
  if (existsSync(WORKER_ATTRIBUTION_PATH)) {
    const mod = await import(WORKER_ATTRIBUTION_PATH);
    return mod.ATTRIBUTION_TOKEN_REGEX;
  }
  return /^beacio_\d{6}_(mcp|cdn|direct|github|npm|hn)_[a-z0-9]{1,40}$/;
})();

describe('generateAttributionToken', () => {
  it('matches the MCP regex and the Worker regex', () => {
    const token = generateAttributionToken({
      now: new Date(Date.UTC(2026, 3, 1)),
      random: () => 0.5,
    });
    expect(token).toMatch(ATTRIBUTION_REGEX);
    expect(token).toMatch(WORKER_REGEX);
    expect(token.length).toBeLessThanOrEqual(80);
  });

  it('encodes UTC year-month with zero-padding', () => {
    const token = generateAttributionToken({
      now: new Date(Date.UTC(2026, 0, 15)), // January 2026 → 202601
      random: () => 0,
    });
    expect(token.startsWith('beacio_202601_mcp_')).toBe(true);
  });

  it('rejects out-of-range suffix length', () => {
    expect(() => generateAttributionToken({ suffixLength: 7 })).toThrow(RangeError);
    expect(() => generateAttributionToken({ suffixLength: 17 })).toThrow(RangeError);
  });

  it('emits a custom channel (hn) within both the MCP and Worker regexes', () => {
    const token = generateAttributionToken({
      channel: 'hn',
      now: new Date(Date.UTC(2026, 3, 1)),
      random: () => 0.5,
    });
    expect(token.startsWith('beacio_202604_hn_')).toBe(true);
    expect(token).toMatch(ATTRIBUTION_REGEX);
    expect(token).toMatch(WORKER_REGEX);
  });

  it('defaults to the mcp channel when none is given', () => {
    const token = generateAttributionToken({ now: new Date(Date.UTC(2026, 3, 1)), random: () => 0 });
    expect(token.startsWith('beacio_202604_mcp_')).toBe(true);
  });

  it('rejects an unknown channel', () => {
    // @ts-expect-error — deliberately invalid channel
    expect(() => generateAttributionToken({ channel: 'twitter' })).toThrow();
  });
});
