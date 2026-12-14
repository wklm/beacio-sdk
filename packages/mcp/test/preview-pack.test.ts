import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { packPreview } from '../src/preview/index.js';
import type { PreviewManifest } from '../src/preview/format.js';
import { PROFILES, runExample } from '../src/tools/example.js';

const hash = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
let root: string;

beforeEach(async () => {root = await mkdtemp(join(await realpath(tmpdir()), 'preview-pack-'));});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

async function build(name: string, files: Record<string, string | Uint8Array>) {
  const directory = join(root, name);
  for (const [path, content] of Object.entries(files)) {
    const file = join(directory, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content);
  }
  return directory;
}

async function prepared(directory: string, spa?: boolean) {
  const result = await packPreview(directory, { spa });
  if (!result.ok) {throw new Error(JSON.stringify(result.issues));}
  return result;
}

describe('the local static preview snapshot', () => {
  it('matches the independent version 1 single-file digest', async () => {
    const directory = await build('static', { 'index.html': '<main>Hello</main>' });
    const result = await prepared(directory);
    expect(result.size).toBe(215);
    expect(Buffer.from(result.bytes()).readUInt32BE()).toBe(193);
    expect(result.sha256).toBe('e12063501240f69cc70bd18e236dd2767e4a7d83deec471356f5b58c96168861');
  });

  it.each(PROFILES)('packs the generated %s app as one exact HTML file', async profile => {
    const { html } = runExample({ profile });
    const directory = await build('static', { 'index.html': html });
    const result = await prepared(directory);
    const data = Buffer.from(html);
    expect(result.manifest).toEqual({
      version: 1, spa: false,
      files: [{ path: 'index.html', size: data.length, sha256: hash(data), type: 'text/html; charset=utf-8' }],
      totalBytes: data.length,
    });
    expect(Buffer.from(result.bytes()).subarray(-data.length)).toEqual(data);
  });

  it('encodes a canonical header and byte-exact assets independently of build path or creation order', async () => {
    const files: Record<string, string | Uint8Array> = {
      'index.html': '<!doctype html><main>Light · 灯</main><script src="/assets/build.js"></script>',
      'assets/build.js': 'throw new Error("never execute a build");',
      '_next/static/chunks/app/(wallet)/[slot]/page-169c.js': 'export default 1;',
      '_app/immutable/entry/start.x.mjs': 'export const start = () => {};',
      'lighting/index.html': '<main>灯</main>',
      'assets/font.woff2': new Uint8Array([0x00, 0xFE, 0x2F, 0xFF]),
      'assets/protocol.wasm': new Uint8Array([0, 0x61, 0x73, 0x6D]),
      'manifest.webmanifest': '{"name":"Scooter"}',
      'assets/Scooter 2.svg': '<svg/>',
      'assets/🏁.css': 'main { color: green }',
      'robots.txt': '',
    };
    const first = await build('dist', files);
    const second = await build('out', Object.fromEntries(Object.entries(files).reverse()));
    const before = await readdir(first);
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    const result = await prepared(first, true);
    const repeat = await prepared(second, true);
    const bytes = Buffer.from(result.bytes());
    expect(bytes).toEqual(Buffer.from(repeat.bytes()));
    expect(result.sha256).toBe(hash(bytes));
    expect(result.size).toBe(bytes.length);
    expect(fetch).not.toHaveBeenCalled();
    expect(await readdir(first)).toEqual(before);

    // Read exactly what a receiver gets, using no packer parsing helpers.
    const headerLength = bytes.readUInt32BE();
    const json = bytes.subarray(4, 4 + headerLength).toString('utf8');
    const manifest: PreviewManifest = JSON.parse(json);
    expect(manifest).toEqual(result.manifest);
    expect(manifest.spa).toBe(true);
    expect(Object.keys(manifest)).toEqual(['version', 'spa', 'files', 'totalBytes']);
    const paths = Object.keys(files).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
    expect(manifest.files.map(f => f.path)).toEqual(paths);
    let offset = 4 + headerLength;
    for (const file of manifest.files) {
      expect(Object.keys(file)).toEqual(['path', 'size', 'sha256', 'type']);
      const body = bytes.subarray(offset, offset + file.size);
      expect(body).toEqual(Buffer.from(files[file.path]));
      expect(file.sha256).toBe(hash(body));
      offset += file.size;
    }
    expect(offset).toBe(bytes.length);
    expect(manifest.totalBytes).toBe(offset - 4 - headerLength);
    expect(JSON.stringify(result)).not.toContain(root);
    expect(JSON.stringify(result)).not.toContain('never execute');
  });

  it('preserves reviewed bytes and immutable metadata when the output or a returned copy changes', async () => {
    const directory = await build('dist', { 'index.html': '<main>Old</main>' });
    const original = await prepared(directory);
    expect(Object.isFrozen(original)).toBe(true);
    expect(Object.isFrozen(original.manifest)).toBe(true);
    expect(Object.isFrozen(original.manifest.files)).toBe(true);
    expect(Object.isFrozen(original.manifest.files[0])).toBe(true);
    original.bytes().fill(42);
    await writeFile(join(directory, 'index.html'), '<main>New</main>');
    const next = await prepared(directory);
    expect(next.sha256).not.toBe(original.sha256);
    expect(hash(original.bytes())).toBe(original.sha256);
    expect(Buffer.from(original.bytes()).toString()).toContain('<main>Old</main>');
  });

  it('leaves SPA fallback opt-in and includes it in the reviewed digest', async () => {
    const directory = await build('bundle', { 'index.html': '<main>ECU</main>' });
    const standard = await prepared(directory);
    const spa = await prepared(directory, true);
    expect(standard.manifest.spa).toBe(false);
    expect(spa.manifest.spa).toBe(true);
    expect(standard.manifest.files).toEqual(spa.manifest.files);
    expect(standard.sha256).not.toBe(spa.sha256);
    // @ts-expect-error Reject string flags at the type and runtime boundaries.
    expect(await packPreview(directory, { spa: 'false' })).toMatchObject({ ok: false, issues: [{ code: 'spa' }] });
  });
});
