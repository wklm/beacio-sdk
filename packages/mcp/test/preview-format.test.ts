import { describe, expect, it } from 'vitest';
import { validatePreviewContent } from '../src/preview/content.js';
import { comparePreviewPaths, PREVIEW_LIMITS, previewContentType, validatePreviewPath } from '../src/preview/format.js';

const bytes = (value: string) => new TextEncoder().encode(value);

describe('shared preview path and MIME policy', () => {
  it.each([
    ['assets/main.CSS', 'text/css; charset=utf-8'],
    ['scripts/sw.js', 'text/javascript; charset=utf-8'],
    ['_next/static/chunks/[...route]/page.abc.mjs', 'text/javascript; charset=utf-8'],
    ['app/index.html', 'text/html; charset=utf-8'],
    ['_nuxt/fonts/phone.woff2', 'font/woff2'],
    ['assets/Dash · day@2x.avif', 'image/avif'],
    ['assets/ble.wasm', 'application/wasm'],
    ['assets/models/curtain.glb', 'model/gltf-binary'],
    ['data/measurements.json', 'application/json; charset=utf-8'],
    ['site.webmanifest', 'application/manifest+json; charset=utf-8'],
  ])('recognizes %s', (path, type) => {
    expect(validatePreviewPath(path)).toBeUndefined();
    expect(previewContentType(path)).toBe(type);
  });

  it.each([
    '', '.', '..', '/', '/main.js', 'a//file.js', 'a/../file.js', './file.js', 'a/./app.js',
    'assets/', String.raw`a\b.js`, 'c:/app.js', 'app.js#foo', 'app.js?other', 'a%2fb.js', '%2e%2e/app.js',
    'a:b.js', 'c\nontrol.js', '\u202eexe.txt', '\uD800.js', 'e\u0301.js', ' a.js', 'assets./a.js',
    '.env', 'a/.github/config.json', 'app.js.map', 'app.map.json', 'debug.ts', 'dump.zip',
    'key.p12', 'service-account.json', 'credentials.json', 'api-keys.json', 'private_key.json', '_routes.json',
    'assets/node_modules/index.js', 'server/api.js', 'package-lock.json', 'tsconfig.build.json',
    'app.constructor', 'app.toString', 'wrangler.json', 'wrangler.toml',
  ])('refuses %j', path => {
    expect(validatePreviewPath(path)).toMatchObject({ path, message: expect.any(String) });
  });

  it('uses the exact segment and UTF-8 byte boundaries', () => {
    const deepest = 'a/'.repeat(PREVIEW_LIMITS.segments - 1) + 'b.js';
    const longest = 'a/'.repeat(3) + '🪩'.repeat(125) + 'abc.js';
    expect(bytes(longest).length).toBe(PREVIEW_LIMITS.pathBytes);
    for (const path of [deepest, longest]) {
      expect(validatePreviewPath(path)).toBeUndefined();
      expect(validatePreviewPath('a/' + path)?.code).toBe('path');
    }
    expect(validatePreviewPath('assets', true)).toBeUndefined();
    expect(validatePreviewPath('assets')?.code).toBe('file-type');
    expect(validatePreviewPath('src', true)?.code).toBe('source');
  });

  it('orders UTF-8 names by bytes, including astral characters', () => {
    const list = ['Z.txt', '灯.txt', '\uE005.txt', '🚲.txt', 'a.txt', 'a.txt.bak', 'A.txt'];
    const expected = [...list].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
    expect([...list].sort(comparePreviewPaths)).toEqual(expected);
  });
});

describe('shared preview content checks', () => {
  it.each([
    'const API_KEY = "fixture-value";',
    'MY_SERVICE_SECRET=fixture-value',
    '{"token":"fixture-value-that-is-private"}',
    'https://demo.invalid/data?access_token=fixture-value',
    '{"refresh_token":"fixture-value"}',
    'Authorization: Bearer ' + 'x'.repeat(24),
    'https://user:fixture-value@demo.invalid/data',
    '-----BEGIN ' + 'PRIVATE KEY-----',
  ])('reports only a remedy for a potential embedded credential in case %#', text => {
    const issue = validatePreviewContent('a.js', bytes(text));
    expect(issue).toMatchObject({ path: 'a.js', code: 'credentials' });
    expect(JSON.stringify(issue)).not.toContain('fixture-value');
  });

  it('accepts a user-input form and dynamic credential references', () => {
    const html = '<input type="password"><script>const auth = "Bearer " + session.token;</script>';
    expect(validatePreviewContent('index.html', bytes(html))).toBeUndefined();
  });

  it('rejects inline script maps, null bytes in text and oversized binary content', () => {
    const inline = '//# sourceMappingURL=data:application/json;base64,e30=';
    expect(validatePreviewContent('app.js', bytes(inline))?.code).toBe('source-map');
    expect(validatePreviewContent('index.html', bytes('<html>\0'))?.code).toBe('encoding');
    const oversized = new Uint8Array(PREVIEW_LIMITS.fileBytes + 1);
    expect(validatePreviewContent('x.bin', oversized)?.code).toBe('file-size');
  });
});
