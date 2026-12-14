import { describe, expect, it, vi } from 'vitest';
import { BeacioError, isAbortError } from '../src/errors';
import { writeInWindows } from '../src/write-windows';
import { characteristicTarget, chunksOf, deferredTarget, flush, resolveWrites, track } from './__testsupport__/windowed-target';

// What ends a run of writeInWindows early: a rejected write, a disconnect, an abort. In each case the
// window's writes are already issued, so the helper waits until all of them have settled, starts no further
// window and never retries.

const range = (from: number, to: number): Array<number> => Array.from({ length: to - from }, (_, offset) => from + offset);

describe('writeInWindows: a rejected write', () => {
  it('waits for the rest of its window, starts no next window, never retries, and rejects WRITE_INCOMPLETE', async () => {
    const { target, pending, writeValueWithoutResponse } = deferredTarget();
    const cause = new DOMException('GATT operation failed for unknown reason.', 'NetworkError');
    const run = track(writeInWindows(target, chunksOf(32), { window: 16 }));
    await flush();
    pending[5].reject(cause);
    await resolveWrites(pending, range(0, 15).filter((index) => index !== 5));
    expect(run.settled).toBe(false);

    await resolveWrites(pending, [15]);
    expect(run.settled).toBe(true);
    expect(writeValueWithoutResponse).toHaveBeenCalledTimes(16);
    expect(new Set(writeValueWithoutResponse.mock.calls.map(([chunk]) => chunk)).size).toBe(16);
    expect(run.error).toBeInstanceOf(BeacioError);
    expect(run.error).toMatchObject({ code: 'WRITE_INCOMPLETE' });
    // Chunks 6 to 15 resolved after the rejected chunk 5: they do not count. The browser's message is sanitized as
    // BeacioError.from does it (its trailing period goes).
    expect((run.error as BeacioError).message).toBe('Write incomplete (5 of 32 chunks written): GATT operation failed for unknown reason');
    expect(run.error).toHaveProperty('cause', cause);
  });

  it("names the lowest-index rejected write's error, whichever rejected first", async () => {
    const { target, pending } = deferredTarget();
    const late = new Error('chunk 9 failed');
    const early = new Error('chunk 3 failed');
    const run = track(writeInWindows(target, chunksOf(16), { window: 16 }));
    await flush();
    pending[9].reject(late);
    await flush();
    pending[3].reject(early);
    await resolveWrites(pending);
    expect((run.error as BeacioError).message).toBe('Write incomplete (3 of 16 chunks written): chunk 3 failed');
    expect(run.error).toHaveProperty('cause', early);
  });

  it('counts the chunks written so far when the total is not known cheaply', async () => {
    const { target, pending } = deferredTarget();
    const run = track(writeInWindows(target, new Set(chunksOf(8)), { window: 4 }));
    await flush();
    await resolveWrites(pending);
    pending[5].reject(new Error('chunk 5 failed'));
    await resolveWrites(pending);
    expect((run.error as BeacioError).message).toBe('Write incomplete (5 chunks written): chunk 5 failed');
  });

  it('with nothing written, rejects with the error through BeacioError.from', async () => {
    const { target, pending } = deferredTarget();
    const cause = new DOMException('GATT Server is disconnected. Cannot perform GATT operations.', 'NetworkError');
    const run = track(writeInWindows(target, chunksOf(4), { window: 4 }));
    await flush();
    pending[0].reject(cause);
    await resolveWrites(pending);
    const expected = BeacioError.from(cause);
    expect(run.error).toBeInstanceOf(BeacioError);
    expect(run.error).toMatchObject({ code: expected.code, message: expected.message });
  });

  it('treats a synchronous throw as that write rejecting, and issues no more of its window', async () => {
    const thrown = new TypeError('not a BufferSource');
    let calls = 0;
    const write = vi.fn((_chunk: BufferSource) => {
      calls += 1;
      if (calls === 3) {throw thrown;}
      return Promise.resolve();
    });
    const error = await writeInWindows({ writeValueWithoutResponse: write }, chunksOf(8), { window: 4 }).catch((error_: unknown) => error_);
    expect(write).toHaveBeenCalledTimes(3);
    expect((error as BeacioError).message).toBe('Write incomplete (2 of 8 chunks written): not a BufferSource');
  });

  it('in a browser that refuses a write while another is pending, windows over 1 fail and window: 1 goes', async () => {
    let busy = false;
    const write = vi.fn((_chunk: BufferSource) => {
      if (busy) {return Promise.reject(new DOMException('GATT operation already in progress.', 'NetworkError'));}
      busy = true;
      return Promise.resolve().then(() => {
        busy = false;
      });
    });
    const target = { writeValueWithoutResponse: write };
    const error = await writeInWindows(target, chunksOf(8), { window: 4 }).catch((error_: unknown) => error_);
    expect(error).toMatchObject({ code: 'WRITE_INCOMPLETE', message: 'Write incomplete (1 of 8 chunks written): GATT operation already in progress' });
    write.mockClear();
    await expect(writeInWindows(target, chunksOf(8), { window: 1 })).resolves.toEqual({ chunksWritten: 8, bytesWritten: 32 });
    expect(write).toHaveBeenCalledTimes(8);
  });
});

describe('writeInWindows: a disconnect', () => {
  it('waits for the current window, starts no next one, and rejects WRITE_INCOMPLETE when part was written', async () => {
    const { target, pending, writeValueWithoutResponse, disconnect } = characteristicTarget();
    const run = track(writeInWindows(target, chunksOf(12), { window: 4 }));
    await flush();
    await resolveWrites(pending);
    expect(writeValueWithoutResponse).toHaveBeenCalledTimes(8);
    disconnect();
    await resolveWrites(pending, [4, 5]);
    expect(run.settled).toBe(false);
    await resolveWrites(pending);
    expect(writeValueWithoutResponse).toHaveBeenCalledTimes(8);
    expect(run.error).toMatchObject({ code: 'WRITE_INCOMPLETE', message: 'Write incomplete (8 of 12 chunks written): disconnected before completion' });
  });

  it("names the window's rejected write as the cause when the disconnect also failed writes", async () => {
    const { target, pending, disconnect } = characteristicTarget();
    const cause = new DOMException('GATT Server is disconnected. Cannot perform GATT operations.', 'NetworkError');
    const run = track(writeInWindows(target, chunksOf(8), { window: 4 }));
    await flush();
    disconnect();
    await resolveWrites(pending, [0, 1]);
    pending[2].reject(cause);
    pending[3].reject(cause);
    await flush();
    expect(run.error).toMatchObject({ code: 'WRITE_INCOMPLETE', message: 'Write incomplete (2 of 8 chunks written): disconnected before completion' });
    expect(run.error).toHaveProperty('cause', cause);
  });

  it('rejects DEVICE_DISCONNECTED when nothing was written', async () => {
    const { target, pending, disconnect } = characteristicTarget();
    const run = track(writeInWindows(target, chunksOf(8), { window: 4 }));
    await flush();
    disconnect();
    for (const write of pending) {write.reject(new DOMException('GATT Server is disconnected.', 'NetworkError'));}
    await flush();
    expect(run.error).toBeInstanceOf(BeacioError);
    expect(run.error).toMatchObject({ code: 'DEVICE_DISCONNECTED' });
  });

  it('listens for gattserverdisconnected only for the call: removed after a success and after a failure', async () => {
    const ok = characteristicTarget();
    const done = track(writeInWindows(ok.target, chunksOf(2), { window: 2 }));
    await flush();
    expect(ok.addEventListener).toHaveBeenCalledTimes(1);
    expect(ok.removeEventListener).not.toHaveBeenCalled();
    await resolveWrites(ok.pending);
    expect(done.value).toEqual({ chunksWritten: 2, bytesWritten: 8 });
    expect(ok.removeEventListener.mock.calls).toEqual(ok.addEventListener.mock.calls);
    expect(ok.addEventListener.mock.calls[0][0]).toBe('gattserverdisconnected');

    const failing = characteristicTarget();
    const failed = track(writeInWindows(failing.target, chunksOf(2), { window: 2 }));
    await flush();
    failing.pending[0].reject(new Error('refused'));
    await resolveWrites(failing.pending);
    expect(failed.error).toBeInstanceOf(BeacioError);
    expect(failing.removeEventListener.mock.calls).toEqual(failing.addEventListener.mock.calls);
  });
});

describe('writeInWindows: an abort', () => {
  it('waits for the current window, starts no next one, and rejects with signal.reason', async () => {
    const { target, pending, writeValueWithoutResponse } = deferredTarget();
    const controller = new AbortController();
    const run = track(writeInWindows(target, chunksOf(12), { window: 4, signal: controller.signal }));
    await flush();
    controller.abort();
    await resolveWrites(pending, [0, 1, 2]);
    expect(run.settled).toBe(false);
    await resolveWrites(pending);
    expect(writeValueWithoutResponse).toHaveBeenCalledTimes(4);
    expect(run.error).toBe(controller.signal.reason);
    expect(isAbortError(run.error)).toBe(true);
  });

  it('runs a generator source to its end (its finally) when the run stops early', async () => {
    const { target, pending } = deferredTarget();
    const controller = new AbortController();
    let closed = false;
    function* source(): Generator<BufferSource> {
      try {
        yield* chunksOf(12);
      } finally {
        closed = true;
      }
    }
    const run = track(writeInWindows(target, source(), { window: 4, signal: controller.signal }));
    await flush();
    controller.abort();
    await resolveWrites(pending);
    expect(isAbortError(run.error)).toBe(true);
    expect(closed).toBe(true);
  });
});

// Once every chunk has been written, the run resolves: an abort or a disconnect matters only while chunks remain.
// After a window resolves the helper pulls one chunk ahead to know; so a chunk count that is an exact multiple of
// the window ends as one that is not. (A caller that sent again after a false error would duplicate data.)
describe('writeInWindows: a run that wrote everything', () => {
  it('resolves when an abort came during the last window of an exact multiple (32 chunks, window 16)', async () => {
    const { target, pending, writeValueWithoutResponse } = deferredTarget();
    const controller = new AbortController();
    const run = track(writeInWindows(target, chunksOf(32), { window: 16, signal: controller.signal }));
    await flush();
    await resolveWrites(pending);
    controller.abort();
    await resolveWrites(pending);
    expect(writeValueWithoutResponse).toHaveBeenCalledTimes(32);
    expect(run.error).toBeUndefined();
    expect(run.value).toEqual({ chunksWritten: 32, bytesWritten: 128 });
  });

  it('resolves when the device disconnected during the last window of an exact multiple', async () => {
    const { target, pending, disconnect, addEventListener, removeEventListener } = characteristicTarget();
    const run = track(writeInWindows(target, chunksOf(32), { window: 16 }));
    await flush();
    await resolveWrites(pending);
    disconnect();
    await resolveWrites(pending);
    expect(run.error).toBeUndefined();
    expect(run.value).toEqual({ chunksWritten: 32, bytesWritten: 128 });
    expect(removeEventListener.mock.calls).toEqual(addEventListener.mock.calls);
  });

  it('rejects an abort during the first window of 32: 16 writes issued, the 17th chunk pulled but not written', async () => {
    const { target, pending, writeValueWithoutResponse } = deferredTarget();
    const controller = new AbortController();
    let pulled = 0;
    let closed = false;
    function* source(): Generator<BufferSource> {
      try {
        for (const chunk of chunksOf(32)) {
          pulled += 1;
          yield chunk;
        }
      } finally {
        closed = true;
      }
    }
    const run = track(writeInWindows(target, source(), { window: 16, signal: controller.signal }));
    await flush();
    controller.abort();
    await resolveWrites(pending);
    expect(run.error).toBe(controller.signal.reason);
    expect(isAbortError(run.error)).toBe(true);
    expect(writeValueWithoutResponse).toHaveBeenCalledTimes(16);
    expect(pulled).toBe(17);
    expect(closed).toBe(true);
  });

  it('still rejects a rejected write in the last window, with nothing left to write', async () => {
    const { target, pending } = deferredTarget();
    const cause = new Error('chunk 31 failed');
    const run = track(writeInWindows(target, chunksOf(32), { window: 16 }));
    await flush();
    await resolveWrites(pending);
    pending[31].reject(cause);
    await resolveWrites(pending);
    expect(run.error).toMatchObject({ code: 'WRITE_INCOMPLETE', message: 'Write incomplete (31 of 32 chunks written): chunk 31 failed' });
    expect(run.error).toHaveProperty('cause', cause);
  });
});
