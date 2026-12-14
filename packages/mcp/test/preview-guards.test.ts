import { link, mkdir, mkdtemp, realpath, rename, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { packPreview } from '../src/preview/index.js';
import { PREVIEW_LIMITS } from '../src/preview/format.js';
import { inspectTree, readAsset, verifyEntry } from '../src/preview/tree.js';

let root: string;
let build: string;

beforeEach(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), 'preview-guards-'));
  build = join(root, 'dist');
  await mkdir(build);
  await writeFile(join(build, 'index.html'), '<main>App</main>');
});
afterEach(async () => {await rm(root, { recursive: true, force: true });});

async function put(path: string, value: string | Uint8Array = 'fixture') {
  const file = join(build, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, value);
  return file;
}

async function rejected(directory = build) {
  const result = await packPreview(directory);
  if (result.ok) {throw new Error('Expected the packer to refuse the directory');}
  expect(result).not.toHaveProperty('bytes');
  expect(result).not.toHaveProperty('manifest');
  expect(JSON.stringify(result)).not.toContain(root);
  expect(Object.isFrozen(result.issues)).toBe(true);
  expect(result.issues.every(issue => issue.message && Object.isFrozen(issue))).toBe(true);
  return result.issues.map(({ path, code }) => [path, code]);
}

describe('preview input boundary', () => {
  it('requires an explicit, existing directory and never searches for a nested output', async () => {
    // @ts-expect-error The API requires a root even when the working directory is a built app.
    expect(await packPreview()).toMatchObject({ ok: false, issues: [{ code: 'directory' }] });
    for (const dir of ['', ' ', join(root, 'missing'), join(build, 'index.html')]) {
      expect(await rejected(dir)).toEqual([['.', 'directory']]);
    }
    await put('.env');
    expect(await rejected(root)).toEqual([['index.html', 'entry']]);
  });

  it('requires a case-sensitive root HTML file', async () => {
    await rename(join(build, 'index.html'), join(build, 'INDEX.HTML'));
    expect(await rejected()).toEqual([['index.html', 'entry']]);
    await rm(join(build, 'INDEX.HTML'));
    await put('index.html/inner.html');
    expect(await rejected()).toEqual([['index.html', 'entry']]);
  });

  it('reports unsafe files once and skips entire private subtrees', async () => {
    for (const path of [
      '.env.production', '.git/config', 'assets/.DS_Store', 'assets/app.js.map', 'dist/config.json',
      'node_modules/pkg/data.js', 'src/main.tsx', 'package.json', 'vite.config.js', '_worker.js',
      '_headers', 'private/logs.txt', 'secrets.json', 'functions/api.js', 'debug.tsx',
    ]) {await put(path);}
    expect(await rejected()).toEqual([
      ['.env.production', 'hidden'], ['.git', 'hidden'], ['_headers', 'config'], ['_worker.js', 'config'],
      ['assets/.DS_Store', 'hidden'], ['assets/app.js.map', 'source-map'], ['debug.tsx', 'file-type'],
      ['dist/config.json', 'config'], ['functions', 'source'], ['node_modules', 'source'],
      ['package.json', 'source'], ['private', 'source'], ['secrets.json', 'credentials'],
      ['src', 'source'], ['vite.config.js', 'config'],
    ]);
  });

  it('refuses links to files, directories and ancestor paths and never includes their targets', async () => {
    const external = join(root, 'outside.txt');
    await writeFile(external, 'private fixture');
    await symlink(external, join(build, 'alias.txt'));
    await symlink(root, join(build, 'cycle'), 'dir');
    await symlink(join(root, 'missing'), join(build, 'missing.txt'));
    await link(external, join(build, 'copy.txt'));
    await symlink(root, join(root, 'alias'), 'dir');
    expect(await rejected()).toEqual([
      ['alias.txt', 'link'], ['copy.txt', 'link'], ['cycle', 'link'], ['missing.txt', 'link'],
    ]);
    expect(await rejected(join(root, 'alias'))).toEqual([['.', 'link']]);
    expect(await rejected(join(root, 'alias', 'dist'))).toEqual([['.', 'link']]);
  });

  it('rejects substitutions between enumeration and read, including a same-size file and a link', async () => {
    const module = await put('app.js', 'old');
    const tree = await inspectTree(build);
    expect(tree.issues).toEqual([]);
    const entry = tree.files.find(file => file.path === 'app.js')!;
    const original = join(root, 'old.js');
    await rename(module, original);
    await put('app.js', 'new');
    expect(await readAsset(entry)).toMatchObject({ path: 'app.js', code: 'changed' });
    expect(await verifyEntry(entry)).toMatchObject({ path: 'app.js', code: 'changed' });
    await rm(module);
    await symlink(original, module);
    expect(await readAsset(entry)).toMatchObject({ path: 'app.js', code: 'changed' });
    expect(await verifyEntry(entry)).toMatchObject({ path: 'app.js', code: 'changed' });
  });

  it('detects replacement of the build directory even when the new tree looks identical', async () => {
    const tree = await inspectTree(build);
    expect(tree.issues).toEqual([]);
    // Keep the original inode alive. Editing its children need not advance the
    // directory timestamps on a filesystem with coarse clock resolution.
    await rename(build, join(root, 'original'));
    await put('index.html', '<main>App</main>');
    expect(await verifyEntry(tree.directories[0])).toMatchObject({ path: '.', code: 'changed' });
  });

  it('returns redacted file-level findings for embedded private values, maps and non-UTF-8 text', async () => {
    const marker = 'dummy-private-example';
    await put('app.js', 'const apiKey = "' + marker + '";');
    await put('app.css', '/*# sourceMappingURL=data:application/json;base64,' + marker + ' */');
    await put('image.png', JSON.stringify({ client_secret: marker }));
    await put('data.json', JSON.stringify({ sources: [marker], mappings: '' }));
    await put('index.html', ' ');
    await put('data.txt', new Uint8Array([0xFF]));
    const issues = await rejected();
    expect(issues).toEqual([
      ['app.css', 'source-map'], ['app.js', 'credentials'], ['data.json', 'source-map'],
      ['data.txt', 'encoding'], ['image.png', 'credentials'], ['index.html', 'entry'],
    ]);
    expect(JSON.stringify(await packPreview(build))).not.toContain(marker);
  });

  it('checks individual and combined file sizes before reading content', async () => {
    const large = await put('large.bin');
    await truncate(large, PREVIEW_LIMITS.fileBytes + 1);
    expect(await rejected()).toEqual([['large.bin', 'file-size']]);
    await truncate(large, PREVIEW_LIMITS.fileBytes);
    const other = await put('other.bin');
    await truncate(other, PREVIEW_LIMITS.totalBytes - PREVIEW_LIMITS.fileBytes);
    expect(await rejected()).toEqual([['.', 'total-size']]);
  });

  it('limits the number of files, even when empty', async () => {
    for (let i = 0; i < PREVIEW_LIMITS.files; i += 50) {
      await Promise.all(Array.from({ length: 50 }, (_, j) => put('chunk-' + (i + j) + '.js', '')));
    }
    expect(await rejected()).toEqual([['.', 'file-count']]);
  });
});
