import { describe, expect, it, vi } from 'vitest';
import { BeacioError } from '../src/errors';
import { writeInWindows } from '../src/write-windows';
import { createConnectedDevice } from './__testsupport__/device-fixture';
import { chunksOf, deferredTarget, flush, resolveWrites, track, writtenIndexes } from './__testsupport__/windowed-target';

// writeInWindows issues up to `window` writeValueWithoutResponse() calls without awaiting between
// them, waits until all have settled, then issues the next window. This file: the input checks, the window
// loop and progress. Rejections, disconnects and aborts: write-windows.failures.test.ts. The default window:
// write-windows.default.test.ts. The static shape: write-windows.types.test.ts.

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error('expected a rejection');
    },
    (error: unknown) => error,
  );
}

describe('writeInWindows: input', () => {
  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])('rejects window %s with INVALID_PARAMETER and writes nothing', async (window) => {
    const { target, writeValueWithoutResponse } = deferredTarget();
    const error = await rejectionOf(writeInWindows(target, chunksOf(3), { window }));
    expect(error).toBeInstanceOf(BeacioError);
    expect(error).toMatchObject({ code: 'INVALID_PARAMETER' });
    expect(writeValueWithoutResponse).not.toHaveBeenCalled();
  });

  it('resolves zeros for an empty iterable, with no write', async () => {
    const { target, writeValueWithoutResponse } = deferredTarget();
    await expect(writeInWindows(target, [], { window: 4 })).resolves.toEqual({ chunksWritten: 0, bytesWritten: 0 });
    expect(writeValueWithoutResponse).not.toHaveBeenCalled();
  });

  it('passes a zero-length chunk through (as its own copy)', async () => {
    const write = vi.fn((_chunk: BufferSource) => Promise.resolve());
    const empty = new Uint8Array(0);
    const result = await writeInWindows({ writeValueWithoutResponse: write }, [new Uint8Array([7]), empty], { window: 2 });
    expect(write.mock.calls.map(([chunk]) => chunk)).toEqual([new Uint8Array([7]), empty]);
    expect(write.mock.calls[1][0]).not.toBe(empty);
    expect(write.mock.calls[1][0].byteLength).toBe(0);
    expect(result).toEqual({ chunksWritten: 2, bytesWritten: 1 });
  });

  it('rejects a chunk over 512 bytes with INVALID_PARAMETER before its window is issued', async () => {
    const write = vi.fn((_chunk: BufferSource) => Promise.resolve());
    const chunks = [...chunksOf(4), new Uint8Array(512), new Uint8Array(513), ...chunksOf(2)];
    const error = await rejectionOf(writeInWindows({ writeValueWithoutResponse: write }, chunks, { window: 4 }));
    expect(error).toBeInstanceOf(BeacioError);
    expect(error).toMatchObject({ code: 'INVALID_PARAMETER' });
    expect((error as BeacioError).message).toContain('513 bytes');
    expect((error as BeacioError).message).toContain('(4 chunks written)');
    // The first window went; none of the second (512 bytes, the 513-byte chunk and two more).
    expect(write).toHaveBeenCalledTimes(4);
  });

  it('accepts a 512-byte chunk', async () => {
    const write = vi.fn((_chunk: BufferSource) => Promise.resolve());
    const result = await writeInWindows({ writeValueWithoutResponse: write }, [new Uint8Array(512)], { window: 1 });
    expect(result).toEqual({ chunksWritten: 1, bytesWritten: 512 });
  });

  it('rejects with the reason of an already-aborted signal, before any write', async () => {
    const { target, writeValueWithoutResponse } = deferredTarget();
    const controller = new AbortController();
    const reason = new DOMException('stopped by the page', 'AbortError');
    controller.abort(reason);
    await expect(writeInWindows(target, chunksOf(3), { window: 2, signal: controller.signal })).rejects.toBe(reason);
    expect(writeValueWithoutResponse).not.toHaveBeenCalled();
  });
});

describe('writeInWindows: the window loop', () => {
  it('issues 16 writes before any settles, and the 17th only after all 16 have settled', async () => {
    const { target, pending, writeValueWithoutResponse } = deferredTarget();
    const run = track(writeInWindows(target, chunksOf(20), { window: 16 }));
    await flush();
    expect(writeValueWithoutResponse).toHaveBeenCalledTimes(16);

    await resolveWrites(pending, [...Array(15).keys()]);
    expect(writeValueWithoutResponse).toHaveBeenCalledTimes(16);
    await resolveWrites(pending, [15]);
    expect(writeValueWithoutResponse).toHaveBeenCalledTimes(20);
    await resolveWrites(pending);
    expect(run.value).toEqual({ chunksWritten: 20, bytesWritten: 80 });
  });

  it('writes in order, and the last window is shorter', async () => {
    const { target, pending, writeValueWithoutResponse } = deferredTarget();
    const run = track(writeInWindows(target, chunksOf(7), { window: 3 }));
    const callsPerWindow: Array<number> = [];
    for (let turn = 0; turn < 3; turn += 1) {
      await flush();
      callsPerWindow.push(writeValueWithoutResponse.mock.calls.length);
      await resolveWrites(pending);
    }
    expect(callsPerWindow).toEqual([3, 6, 7]);
    expect(writtenIndexes(writeValueWithoutResponse)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(run.value).toEqual({ chunksWritten: 7, bytesWritten: 28 });
  });

  it('window: 1 awaits each write', async () => {
    const { target, pending, writeValueWithoutResponse } = deferredTarget();
    const run = track(writeInWindows(target, chunksOf(3), { window: 1 }));
    for (let written = 0; written < 3; written += 1) {
      await flush();
      expect(writeValueWithoutResponse).toHaveBeenCalledTimes(written + 1);
      await resolveWrites(pending, [written]);
    }
    expect(run.value).toEqual({ chunksWritten: 3, bytesWritten: 12 });
  });

  it('pulls at most one chunk past the window it is sending (the look-ahead, once that window has resolved)', async () => {
    const { target, pending, writeValueWithoutResponse } = deferredTarget();
    let pulled = 0;
    /** For each pull: how many chunks were pulled before it, minus the writes issued so far. */
    const pastIssued: Array<number> = [];
    function* source(): Generator<BufferSource> {
      for (const chunk of chunksOf(10)) {
        pastIssued.push(pulled - writeValueWithoutResponse.mock.calls.length);
        pulled += 1;
        yield chunk;
      }
    }
    const run = track(writeInWindows(target, source(), { window: 4 }));
    await flush();
    expect(pulled).toBe(4);
    await resolveWrites(pending, [0, 1, 2]);
    expect(pulled).toBe(4);
    await resolveWrites(pending, [3]);
    expect(pulled).toBe(8);
    await resolveWrites(pending);
    await resolveWrites(pending);
    expect(run.value).toEqual({ chunksWritten: 10, bytesWritten: 40 });
    // The first window fills from nothing; each later window opens with the chunk the look-ahead pulled.
    expect(pastIssued).toEqual([0, 1, 2, 3, 0, 1, 2, 3, 0, 1]);
  });

  it('keeps issue order through a BeacioDevice wrapper', async () => {
    const harness = createConnectedDevice();
    await harness.device.connect();
    const target = {
      writeValueWithoutResponse: (value: BufferSource) =>
        harness.device.writeWithoutResponse('heart_rate', 'heart_rate_measurement', value),
    };
    const result = await writeInWindows(target, chunksOf(40), { window: 16 });
    expect(result).toEqual({ chunksWritten: 40, bytesWritten: 160 });
    const order = harness.writeValueWithoutResponse.mock.calls.map((call: Array<unknown>) => (call[0] as Uint8Array)[0]);
    expect(order).toEqual([...Array(40).keys()]);
  });
});

describe('writeInWindows: progress', () => {
  it('calls onProgress once after each fully resolved window, with the totals so far', async () => {
    const write = vi.fn((_chunk: BufferSource) => Promise.resolve());
    const onProgress = vi.fn();
    const chunks = [...chunksOf(5), new Uint8Array(1)];
    const result = await writeInWindows({ writeValueWithoutResponse: write }, chunks, { window: 4, onProgress });
    expect(onProgress.mock.calls).toEqual([[{ chunksWritten: 4, bytesWritten: 16 }], [{ chunksWritten: 6, bytesWritten: 21 }]]);
    expect(result).toEqual({ chunksWritten: 6, bytesWritten: 21 });
  });

  it('stops when onProgress throws: no further window, and the call rejects with that error', async () => {
    const write = vi.fn((_chunk: BufferSource) => Promise.resolve());
    const thrown = new Error('the progress bar is gone');
    const onProgress = vi.fn(() => {
      throw thrown;
    });
    await expect(writeInWindows({ writeValueWithoutResponse: write }, chunksOf(8), { window: 4, onProgress })).rejects.toBe(thrown);
    expect(write).toHaveBeenCalledTimes(4);
    expect(onProgress).toHaveBeenCalledTimes(1);
  });
});
