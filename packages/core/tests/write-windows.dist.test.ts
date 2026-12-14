// @vitest-environment node
/**
 * writeInWindows is part of the package's root entry. This test imports it from the BUILT root entry
 * (dist/index.mjs and dist/index.js, the files package.json "exports" names for ".") the way a user's bundler
 * or require() does, and runs it against a mock target: the minified build keeps the function and its option
 * and result names working. The other write-windows tests import src/. The gate builds packages before tests;
 * a missing dist fails here loudly.
 */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './__testsupport__/declared-names';
import type * as RootEntryModule from '../src/index';

type RootEntry = typeof RootEntryModule;

const pkg: { exports: { '.': { import: string; require: string } } } = JSON.parse(
  readFileSync(join(ROOT, 'package.json'), 'utf8'),
);

async function loadRoot(format: 'esm' | 'cjs'): Promise<RootEntry> {
  const conditions = pkg.exports['.'];
  if (format === 'esm') {return import(pathToFileURL(join(ROOT, conditions.import)).href);}
  return createRequire(import.meta.url)(join(ROOT, conditions.require));
}

describe('writeInWindows from the built root entry', () => {
  it.each(['esm', 'cjs'] as const)('%s: writes every chunk in windows and reports progress', async (format) => {
    const { writeInWindows } = await loadRoot(format);
    const write = vi.fn((_chunk: BufferSource) => Promise.resolve());
    const onProgress = vi.fn();
    const chunks = [new Uint8Array([0, 0]), new Uint8Array([1]), new Uint8Array([2, 2, 2])];

    const result = await writeInWindows({ writeValueWithoutResponse: write }, chunks, { window: 2, onProgress });

    expect(result).toEqual({ chunksWritten: 3, bytesWritten: 6 });
    expect(write.mock.calls.map(([chunk]) => chunk)).toEqual(chunks);
    expect(onProgress.mock.calls).toEqual([
      [{ chunksWritten: 2, bytesWritten: 3 }],
      [{ chunksWritten: 3, bytesWritten: 6 }],
    ]);
  });

  it.each(['esm', 'cjs'] as const)('%s: a rejected write rejects WRITE_INCOMPLETE with the count', async (format) => {
    const { writeInWindows, BeacioError } = await loadRoot(format);
    const failure = new Error('write refused');
    const write = vi.fn((chunk: BufferSource) =>
      new Uint8Array(chunk instanceof ArrayBuffer ? chunk : chunk.buffer)[0] === 2
        ? Promise.reject(failure)
        : Promise.resolve(),
    );
    const chunks = [new Uint8Array([0]), new Uint8Array([1]), new Uint8Array([2]), new Uint8Array([3])];

    const error: unknown = await writeInWindows({ writeValueWithoutResponse: write }, chunks, { window: 2 }).then(
      () => null,
      (error_: unknown) => error_,
    );

    expect(error).toBeInstanceOf(BeacioError);
    expect(error).toMatchObject({ code: 'WRITE_INCOMPLETE' });
    expect(error).toHaveProperty('cause', failure);
    expect((error as Error).message).toBe('Write incomplete (2 of 4 chunks written): write refused');
  });
});
