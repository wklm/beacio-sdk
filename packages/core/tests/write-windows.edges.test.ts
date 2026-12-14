import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { BeacioError } from '../src/errors';
import { writeInWindows } from '../src/write-windows';
import type { WriteInWindowsOptions } from '../src/write-windows';
import { characteristicTarget, chunksOf } from './__testsupport__/windowed-target';

// What a JavaScript caller can pass that the types refuse: a value that is not iterable, a chunk that is
// not a BufferSource, a window that is not a number, null options; and an array that grows during the run.

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error('expected a rejection');
    },
    (error: unknown) => error,
  );
}

/** A value the types refuse, as a JavaScript caller passes it. */
const untyped = <T>(value: unknown): T => value as T;

const resolvingWrite = () => vi.fn((_chunk: BufferSource) => Promise.resolve());

/** A resizable ArrayBuffer (ES2024; the package's TypeScript lib predates it). */
interface ResizableBuffer extends ArrayBuffer {
  resize(byteLength: number): void;
}
const resizable = (maxByteLength: number): ResizableBuffer =>
  new (untyped<new (length: number, options: { maxByteLength: number }) => ResizableBuffer>(ArrayBuffer))(maxByteLength, {
    maxByteLength,
  });

/** The bytes a write was given. */
const bytesOf = (chunk: BufferSource): Uint8Array =>
  ArrayBuffer.isView(chunk) ? new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength) : new Uint8Array(chunk);

describe('writeInWindows: chunks that are not iterable', () => {
  it.each([
    ['null', null],
    ['an async iterable', { async *[Symbol.asyncIterator]() {} }],
  ])('%s rejects with a TypeError and leaves no disconnect listener behind', async (_name, chunks) => {
    const { target, addEventListener, removeEventListener, writeValueWithoutResponse } = characteristicTarget();
    const error = await rejectionOf(writeInWindows(target, untyped<Iterable<BufferSource>>(chunks), { window: 4 }));
    expect(error).toBeInstanceOf(TypeError);
    expect(removeEventListener.mock.calls).toEqual(addEventListener.mock.calls);
    expect(writeValueWithoutResponse).not.toHaveBeenCalled();
  });
});

describe('writeInWindows: a chunk that is not a BufferSource', () => {
  it.each([
    ['a string', 'abc'],
    ['null', null],
    ['a number', 4],
    ['an object with a byteLength', { byteLength: 4 }],
    ['a plain array', [1, 2, 3]],
  ])('%s is INVALID_PARAMETER before its window is issued', async (_name, bad) => {
    const write = resolvingWrite();
    const chunks = untyped<Array<BufferSource>>([...chunksOf(4), new Uint8Array(1), bad, ...chunksOf(2)]);
    const error = await rejectionOf(writeInWindows({ writeValueWithoutResponse: write }, chunks, { window: 4 }));
    expect(error).toBeInstanceOf(BeacioError);
    expect(error).toMatchObject({
      code: 'INVALID_PARAMETER',
      message: 'Invalid chunk 5: not an ArrayBuffer or a view of one (4 chunks written).',
    });
    // The first window went; none of the second.
    expect(write).toHaveBeenCalledTimes(4);
  });

  it('accepts an ArrayBuffer, a DataView, an offset view and a buffer from another realm', async () => {
    const write = resolvingWrite();
    const backing = new ArrayBuffer(10);
    const foreign = untyped<ArrayBuffer>(runInNewContext('new ArrayBuffer(3)'));
    expect(foreign instanceof ArrayBuffer).toBe(false);
    const chunks: Array<BufferSource> = [new ArrayBuffer(2), new DataView(backing, 1, 4), new Uint8Array(backing, 6, 4), foreign];
    new Uint8Array(backing).forEach((_, index, bytes) => {
      bytes[index] = index;
    });
    const result = await writeInWindows({ writeValueWithoutResponse: write }, chunks, { window: 2 });
    expect(result).toEqual({ chunksWritten: 4, bytesWritten: 13 });
    // Each write gets a copy of the chunk's own bytes only: an offset view's range, not its whole buffer.
    expect(write.mock.calls.map(([chunk]) => [...bytesOf(chunk)])).toEqual([[0, 0], [1, 2, 3, 4], [6, 7, 8, 9], [0, 0, 0]]);
    for (const [index, [chunk]] of write.mock.calls.entries()) {
      expect(chunk).not.toBe(chunks[index]);
      expect(ArrayBuffer.isView(chunk) ? chunk.buffer.byteLength : -1).toBe(chunk.byteLength);
    }
  });
});

describe('writeInWindows: a window or options a JavaScript caller passes', () => {
  it.each([
    ['null', null, 'Invalid window: null. Must be an integer of at least 1.'],
    ['a numeric string', '16', 'Invalid window: the string "16". Must be an integer of at least 1.'],
    ['a bigint', 16n, 'Invalid window: a value of type bigint. Must be an integer of at least 1.'],
    ['an object', { valueOf: (): number => 16 }, 'Invalid window: a value of type object. Must be an integer of at least 1.'],
    ['a fraction', 1.5, 'Invalid window: 1.5. Must be an integer of at least 1.'],
  ])('a window that is %s is INVALID_PARAMETER, with nothing written', async (_name, window, message) => {
    const write = resolvingWrite();
    const error = await rejectionOf(
      writeInWindows({ writeValueWithoutResponse: write }, chunksOf(3), { window: untyped<number>(window) }),
    );
    expect(error).toBeInstanceOf(BeacioError);
    expect(error).toMatchObject({ code: 'INVALID_PARAMETER', message });
    expect(write).not.toHaveBeenCalled();
  });

  it('reads null options as no options', async () => {
    const write = resolvingWrite();
    const result = await writeInWindows({ writeValueWithoutResponse: write }, chunksOf(3), untyped<undefined>(null));
    expect(result).toEqual({ chunksWritten: 3, bytesWritten: 12 });
    expect(write).toHaveBeenCalledTimes(3);
  });
});

describe('writeInWindows: an array that grows during the run', () => {
  it('takes the total once at the start, and drops "of y" once more chunks than that were written', async () => {
    const chunks = chunksOf(4);
    let calls = 0;
    const write = vi.fn((_chunk: BufferSource) => (calls++ === 6 ? Promise.reject(new Error('chunk 6 failed')) : Promise.resolve()));
    const onProgress = vi.fn(() => {
      if (chunks.length === 4) {chunks.push(...chunksOf(4));}
    });
    const error = await rejectionOf(writeInWindows({ writeValueWithoutResponse: write }, chunks, { window: 2, onProgress }));
    expect(write).toHaveBeenCalledTimes(8);
    expect(error).toMatchObject({ code: 'WRITE_INCOMPLETE', message: 'Write incomplete (6 chunks written): chunk 6 failed' });
  });

  it('keeps "of y" while the count fits the total taken at the start', async () => {
    const chunks = chunksOf(4);
    let calls = 0;
    const write = vi.fn((_chunk: BufferSource) => (calls++ === 3 ? Promise.reject(new Error('chunk 3 failed')) : Promise.resolve()));
    const onProgress = vi.fn(() => {
      if (chunks.length === 4) {chunks.push(...chunksOf(4));}
    });
    const error = await rejectionOf(writeInWindows({ writeValueWithoutResponse: write }, chunks, { window: 2, onProgress }));
    expect(error).toMatchObject({ message: 'Write incomplete (3 of 4 chunks written): chunk 3 failed' });
  });
});

describe('writeInWindows: a bad value in the look-ahead slot (the first chunk of the next window)', () => {
  // After a window resolves, the helper takes one value ahead; a null there must not read as "nothing taken".
  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a string', 'abc'],
  ])('%s at index 4 with window 4, or at index 1 with window 1, is INVALID_PARAMETER', async (_name, bad) => {
    for (const [window, index] of [
      [4, 4],
      [1, 1],
    ] as const) {
      const write = resolvingWrite();
      const chunks = untyped<Array<BufferSource>>([...chunksOf(index), bad, ...chunksOf(3)]);
      const error = await rejectionOf(writeInWindows({ writeValueWithoutResponse: write }, chunks, { window }));
      expect(error).toMatchObject({
        code: 'INVALID_PARAMETER',
        message: `Invalid chunk ${index}: not an ArrayBuffer or a view of one (${index} chunks written).`,
      });
      expect(write).toHaveBeenCalledTimes(index);
    }
  });
});

describe('writeInWindows: each chunk is copied when it is taken', () => {
  /** One buffer, refilled with i for the i-th chunk: a source that reuses its buffer. */
  function* refilled(count: number): Generator<BufferSource> {
    const buffer = new Uint8Array(1);
    for (let index = 0; index < count; index += 1) {
      buffer[0] = index;
      yield buffer;
    }
  }

  it.each([1, 4, 16])('sends what a source that refills one buffer gave, at window %i', async (window) => {
    const sentAtCall: Array<number> = [];
    const write = vi.fn((chunk: BufferSource) => {
      sentAtCall.push(bytesOf(chunk)[0]);
      return Promise.resolve();
    });
    const result = await writeInWindows({ writeValueWithoutResponse: write }, refilled(8), { window });
    expect(result).toEqual({ chunksWritten: 8, bytesWritten: 8 });
    // Read at each call, as a browser copies the value: without the copy, window 4 sent [3, 3, 3, 3, 7, 7, 7, 7].
    expect(sentAtCall).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    // And after the run: each call was given its own copy, so a reader that looks later sees the same bytes.
    expect(write.mock.calls.map(([chunk]) => bytesOf(chunk)[0])).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  function detach(buffer: ArrayBuffer): void {
    structuredClone(buffer, { transfer: [buffer] });
    expect(buffer.byteLength).toBe(0);
  }

  /** Each kind, made fresh; a view is made before its buffer is detached (a DataView cannot be made after). */
  const detachedKinds: Array<[string, () => BufferSource]> = [
    [
      'a detached ArrayBuffer',
      () => {
        const buffer = new ArrayBuffer(4);
        detach(buffer);
        return buffer;
      },
    ],
    [
      'a Uint8Array over one',
      () => {
        const buffer = new ArrayBuffer(4);
        const view = new Uint8Array(buffer);
        detach(buffer);
        return view;
      },
    ],
    [
      'a DataView over one (its getters throw)',
      () => {
        const buffer = new ArrayBuffer(4);
        const view = new DataView(buffer);
        detach(buffer);
        return view;
      },
    ],
    [
      'a DataView past the end of a resizable buffer that shrank (its getters throw)',
      () => {
        const buffer = resizable(8);
        const view = new DataView(buffer, 4, 4);
        buffer.resize(2);
        return view;
      },
    ],
  ];

  it('sends a typed array past the end of a resizable buffer that shrank as a 0-byte write, as its getters say', async () => {
    const write = resolvingWrite();
    const buffer = resizable(8);
    const view = new Uint8Array(buffer, 4, 4);
    buffer.resize(2);
    const result = await writeInWindows({ writeValueWithoutResponse: write }, [view], { window: 1 });
    expect(result).toEqual({ chunksWritten: 1, bytesWritten: 0 });
    expect(write.mock.calls[0][0].byteLength).toBe(0);
  });

  it.each(detachedKinds)('refuses %s, in a window and in the look-ahead slot', async (_name, make) => {
    for (const [index, written] of [
      [2, 0],
      [4, 4],
    ] as const) {
      const write = resolvingWrite();
      const chunks = [...chunksOf(index), make()];
      const error = await rejectionOf(writeInWindows({ writeValueWithoutResponse: write }, chunks, { window: 4 }));
      expect(error).toBeInstanceOf(BeacioError);
      expect(error).toMatchObject({
        code: 'INVALID_PARAMETER',
        message: `Invalid chunk ${index}: its bytes cannot be read (a detached or out-of-bounds buffer) (${written} chunks written).`,
      });
      expect(write).toHaveBeenCalledTimes(written);
    }
  });
});

describe('writeInWindows: a value is a buffer only if the engine says so', () => {
  it.each([
    ['an object tagged ArrayBuffer', { [Symbol.toStringTag]: 'ArrayBuffer' }],
    ['an object tagged ArrayBuffer with a byteLength', { [Symbol.toStringTag]: 'ArrayBuffer', byteLength: 4 }],
    ['a SharedArrayBuffer itself', new SharedArrayBuffer(4)],
    ['a Proxy around a real ArrayBuffer', new Proxy(new ArrayBuffer(4), {})],
  ])('%s is INVALID_PARAMETER, with nothing written', async (_name, fake) => {
    const write = resolvingWrite();
    const error = await rejectionOf(writeInWindows({ writeValueWithoutResponse: write }, untyped<Array<BufferSource>>([fake]), { window: 1 }));
    expect(error).toBeInstanceOf(BeacioError);
    expect(error).toMatchObject({
      code: 'INVALID_PARAMETER',
      message: 'Invalid chunk 0: not an ArrayBuffer or a view of one (0 chunks written).',
    });
    expect(write).not.toHaveBeenCalled();
  });

  it("reads a real view's range with the built-in getters, not an own byteLength property", async () => {
    const view = new Uint8Array([1, 2, 3, 4]);
    Object.defineProperty(view, 'byteLength', { value: 1 });
    const write = resolvingWrite();
    const result = await writeInWindows({ writeValueWithoutResponse: write }, [view], { window: 1 });
    expect(result).toEqual({ chunksWritten: 1, bytesWritten: 4 });
    expect([...bytesOf(write.mock.calls[0][0])]).toEqual([1, 2, 3, 4]);
  });

  it('reads the true range of a Uint8Array subclass that overrides byteLength and byteOffset', async () => {
    class Lying extends Uint8Array<ArrayBuffer> {}
    Object.defineProperty(Lying.prototype, 'byteLength', { get: () => 1 });
    Object.defineProperty(Lying.prototype, 'byteOffset', { get: () => 3 });
    const lying = new Lying(new Uint8Array([1, 2, 3, 4]).buffer);
    expect([lying.byteLength, lying.byteOffset]).toEqual([1, 3]);
    const write = resolvingWrite();
    const result = await writeInWindows({ writeValueWithoutResponse: write }, [lying], { window: 1 });
    expect(result).toEqual({ chunksWritten: 1, bytesWritten: 4 });
    expect([...bytesOf(write.mock.calls[0][0])]).toEqual([1, 2, 3, 4]);
  });

  it('copies the range of a typed array and of a DataView from another realm', async () => {
    const chunks = untyped<Array<BufferSource>>([
      runInNewContext('new Uint8Array([1, 2, 3, 4]).subarray(1, 3)'),
      runInNewContext('new DataView(new Uint8Array([9, 8, 7, 6]).buffer, 1, 2)'),
    ]);
    expect(chunks.map((chunk) => chunk instanceof Uint8Array || chunk instanceof DataView)).toEqual([false, false]);
    const write = resolvingWrite();
    const result = await writeInWindows({ writeValueWithoutResponse: write }, chunks, { window: 2 });
    expect(result).toEqual({ chunksWritten: 2, bytesWritten: 4 });
    expect(write.mock.calls.map(([chunk]) => [...bytesOf(chunk)])).toEqual([
      [2, 3],
      [8, 7],
    ]);
  });

  it('copies a view over a SharedArrayBuffer into a plain buffer', async () => {
    const shared = new Uint8Array(new SharedArrayBuffer(2));
    shared.set([5, 6]);
    const write = resolvingWrite();
    await writeInWindows({ writeValueWithoutResponse: write }, untyped<Array<BufferSource>>([shared]), { window: 1 });
    const [sent] = write.mock.calls[0];
    expect(Object.prototype.toString.call(ArrayBuffer.isView(sent) ? sent.buffer : sent)).toBe('[object ArrayBuffer]');
    expect([...bytesOf(sent)]).toEqual([5, 6]);
  });
});

describe('writeInWindows: options that are not an object', () => {
  it.each([
    ['a number (a window in the place of the options)', 4, 'Invalid options: 4. Pass an object, such as { window: 16 }.'],
    ['a string', '4', 'Invalid options: the string "4". Pass an object, such as { window: 16 }.'],
    ['a boolean', true, 'Invalid options: a value of type boolean. Pass an object, such as { window: 16 }.'],
    ['a function', (): number => 4, 'Invalid options: a value of type function. Pass an object, such as { window: 16 }.'],
  ])('%s is INVALID_PARAMETER, with nothing written', async (_name, options, message) => {
    const write = resolvingWrite();
    const error = await rejectionOf(
      writeInWindows({ writeValueWithoutResponse: write }, chunksOf(3), untyped<WriteInWindowsOptions>(options)),
    );
    expect(error).toBeInstanceOf(BeacioError);
    expect(error).toMatchObject({ code: 'INVALID_PARAMETER', message });
    expect(write).not.toHaveBeenCalled();
  });
});

describe("writeInWindows: the browser's message in WRITE_INCOMPLETE", () => {
  it('is sanitized as BeacioError.from does: first line only, no native URL', async () => {
    let calls = 0;
    const cause = new Error('GATT operation failed.\n    at write (webkit://beacio/page.js:12:3)');
    const write = vi.fn((_chunk: BufferSource) => (calls++ === 2 ? Promise.reject(cause) : Promise.resolve()));
    const error = await rejectionOf(writeInWindows({ writeValueWithoutResponse: write }, chunksOf(8), { window: 4 }));
    expect(error).toMatchObject({ code: 'WRITE_INCOMPLETE', message: 'Write incomplete (2 of 8 chunks written): GATT operation failed' });
    expect(error).toHaveProperty('cause', cause);
    expect(error).not.toHaveProperty('retryAfterMs', expect.any(Number));
  });
});
