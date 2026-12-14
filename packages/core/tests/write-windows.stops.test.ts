import { describe, expect, it, vi } from 'vitest';
import { BeacioError, isAbortError } from '../src/errors';
import { writeInWindows } from '../src/write-windows';
import { characteristicTarget, chunksOf, deferredTarget, flush, resolveWrites, track } from './__testsupport__/windowed-target';

// The cases around a stop: an abort and a disconnect in one window, no progress for a window that did not
// fully resolve, the disconnect listener removed on every path, a stop fired from inside a write call, and the
// cause of DEVICE_DISCONNECTED.

describe('writeInWindows: an abort and a disconnect in one window', () => {
  it.each(['disconnect first', 'abort first'] as const)('%s: the abort wins and the call rejects with signal.reason', async (order) => {
    const { target, pending, disconnect } = characteristicTarget();
    const controller = new AbortController();
    const run = track(writeInWindows(target, chunksOf(8), { window: 4, signal: controller.signal }));
    await flush();
    if (order === 'disconnect first') {
      disconnect();
      controller.abort();
    } else {
      controller.abort();
      disconnect();
    }
    await resolveWrites(pending);
    expect(run.error).toBe(controller.signal.reason);
    expect(isAbortError(run.error)).toBe(true);
  });
});

describe('writeInWindows: progress only for a fully resolved window', () => {
  it('is not called for a window with a rejected write', async () => {
    const { target, pending } = deferredTarget();
    const onProgress = vi.fn();
    const run = track(writeInWindows(target, chunksOf(12), { window: 4, onProgress }));
    await flush();
    await resolveWrites(pending);
    pending[5].reject(new Error('chunk 5 failed'));
    await resolveWrites(pending);
    expect(run.error).toMatchObject({ code: 'WRITE_INCOMPLETE' });
    expect(onProgress.mock.calls).toEqual([[{ chunksWritten: 4, bytesWritten: 16 }]]);
  });
});

describe('writeInWindows: progress for a resolved window that an abort then ends', () => {
  it('is called with that window\'s totals, and then the call rejects with signal.reason', async () => {
    const { target, pending } = deferredTarget();
    const controller = new AbortController();
    const onProgress = vi.fn();
    const run = track(writeInWindows(target, chunksOf(4, 1), { window: 2, signal: controller.signal, onProgress }));
    await flush();
    controller.abort();
    await resolveWrites(pending);
    expect(run.error).toBe(controller.signal.reason);
    expect(onProgress.mock.calls).toEqual([[{ chunksWritten: 2, bytesWritten: 2 }]]);
  });
});

describe('writeInWindows: the disconnect listener on every path', () => {
  it('is removed after an abort', async () => {
    const { target, pending, addEventListener, removeEventListener } = characteristicTarget();
    const controller = new AbortController();
    const run = track(writeInWindows(target, chunksOf(8), { window: 4, signal: controller.signal }));
    await flush();
    controller.abort();
    await resolveWrites(pending);
    expect(isAbortError(run.error)).toBe(true);
    expect(addEventListener).toHaveBeenCalledTimes(1);
    expect(removeEventListener.mock.calls).toEqual(addEventListener.mock.calls);
  });

  it('is removed after onProgress throws, on the last window too (the call rejects with that error as is)', async () => {
    for (const count of [8, 4]) {
      const { target, pending, addEventListener, removeEventListener } = characteristicTarget();
      const thrown = new Error('the progress bar is gone');
      const run = track(
        writeInWindows(target, chunksOf(count), {
          window: 4,
          onProgress: () => {
            throw thrown;
          },
        }),
      );
      await flush();
      await resolveWrites(pending);
      expect(run.error).toBe(thrown);
      expect(addEventListener).toHaveBeenCalledTimes(1);
      expect(removeEventListener.mock.calls).toEqual(addEventListener.mock.calls);
    }
  });
});

describe('writeInWindows: a stop fired from inside a write call', () => {
  it('an abort from the third call: no more of the window is issued, no progress, and the call rejects (16 of 16 pulled)', async () => {
    const controller = new AbortController();
    const onProgress = vi.fn();
    let calls = 0;
    const write = vi.fn((_chunk: BufferSource) => {
      calls += 1;
      if (calls === 3) {controller.abort();}
      return Promise.resolve();
    });
    const error = await writeInWindows({ writeValueWithoutResponse: write }, chunksOf(16), {
      window: 16,
      signal: controller.signal,
      onProgress,
    }).catch((error_: unknown) => error_);
    expect(write).toHaveBeenCalledTimes(3);
    expect(error).toBe(controller.signal.reason);
    expect(onProgress).not.toHaveBeenCalled();
  });

  it('a disconnect from the third call: no more of the window is issued, and the call rejects WRITE_INCOMPLETE', async () => {
    const { target, pending, disconnect, writeValueWithoutResponse } = characteristicTarget();
    let calls = 0;
    const disconnecting = {
      ...target,
      writeValueWithoutResponse: (chunk: BufferSource) => {
        const write = writeValueWithoutResponse(chunk);
        calls += 1;
        if (calls === 3) {disconnect();}
        return write;
      },
    };
    const run = track(writeInWindows(disconnecting, chunksOf(16), { window: 16 }));
    await flush();
    expect(writeValueWithoutResponse).toHaveBeenCalledTimes(3);
    await resolveWrites(pending);
    expect(run.error).toMatchObject({
      code: 'WRITE_INCOMPLETE',
      message: 'Write incomplete (3 of 16 chunks written): disconnected before completion',
    });
  });

  it('an abort while the next window is pulled: none of that window is issued', async () => {
    const controller = new AbortController();
    const write = vi.fn((_chunk: BufferSource) => Promise.resolve());
    function* source(): Generator<BufferSource> {
      for (const [index, chunk] of chunksOf(12).entries()) {
        if (index === 6) {controller.abort();}
        yield chunk;
      }
    }
    const error = await writeInWindows({ writeValueWithoutResponse: write }, source(), {
      window: 4,
      signal: controller.signal,
    }).catch((error_: unknown) => error_);
    expect(write).toHaveBeenCalledTimes(4);
    expect(error).toBe(controller.signal.reason);
  });
});

describe('writeInWindows: the cause of DEVICE_DISCONNECTED', () => {
  it("is the lowest-index rejected write's error when nothing was written", async () => {
    const { target, pending, disconnect } = characteristicTarget();
    const errors = chunksOf(4).map((_, index) => new DOMException(`chunk ${index}: GATT Server is disconnected.`, 'NetworkError'));
    const run = track(writeInWindows(target, chunksOf(8), { window: 4 }));
    await flush();
    disconnect();
    for (const [index, write] of pending.entries()) {write.reject(errors[index]);}
    await flush();
    expect(run.error).toBeInstanceOf(BeacioError);
    expect(run.error).toMatchObject({ code: 'DEVICE_DISCONNECTED' });
    expect(run.error).toHaveProperty('cause', errors[0]);
  });

  it('is absent when no write rejected: a disconnect before the first write', async () => {
    const { target, disconnect, writeValueWithoutResponse } = characteristicTarget();
    function* source(): Generator<BufferSource> {
      disconnect();
      yield* chunksOf(8);
    }
    const error = await writeInWindows(target, source(), { window: 4 }).catch((error_: unknown) => error_);
    expect(writeValueWithoutResponse).not.toHaveBeenCalled();
    expect(error).toBeInstanceOf(BeacioError);
    expect(error).toMatchObject({ code: 'DEVICE_DISCONNECTED' });
    expect(error).not.toHaveProperty('cause');
  });
});
