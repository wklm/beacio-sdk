import { vi } from 'vitest';

/** One write a {@link deferredTarget} was given, pending until the test settles it. */
export interface PendingWrite {
  readonly chunk: BufferSource;
  readonly resolve: () => void;
  readonly reject: (error: unknown) => void;
}

/** A write target whose every write stays pending until the test resolves or rejects it. */
export function deferredTarget() {
  const pending: Array<PendingWrite> = [];
  const writeValueWithoutResponse = vi.fn(
    (chunk: BufferSource) =>
      new Promise<void>((resolve, reject) => {
        pending.push({ chunk, resolve, reject });
      }),
  );
  return { target: { writeValueWithoutResponse }, pending, writeValueWithoutResponse };
}

/** A real characteristic's shape: a deferred target with `service.device`, an EventTarget whose listeners are spied. */
export function characteristicTarget() {
  const { pending, writeValueWithoutResponse } = deferredTarget();
  const device = new EventTarget();
  const addEventListener = vi.spyOn(device, 'addEventListener');
  const removeEventListener = vi.spyOn(device, 'removeEventListener');
  const target = { writeValueWithoutResponse, service: { device } };
  const disconnect = (): void => {
    device.dispatchEvent(new Event('gattserverdisconnected'));
  };
  return { target, pending, writeValueWithoutResponse, addEventListener, removeEventListener, disconnect };
}

/** `count` chunks of `size` bytes; chunk i is filled with i (mod 256), so its bytes name it. ArrayBuffer-backed, as a BufferSource must be. */
export function chunksOf(count: number, size = 4): Array<Uint8Array<ArrayBuffer>> {
  return Array.from({ length: count }, (_, index) => new Uint8Array(size).fill(index % 256));
}

/** The fill byte of each written chunk, in call order. */
export function writtenIndexes(write: ReturnType<typeof deferredTarget>['writeValueWithoutResponse']): Array<number> {
  return write.mock.calls.map(([chunk]) => new Uint8Array(chunk instanceof ArrayBuffer ? chunk : chunk.buffer)[0]);
}

/** Let every queued microtask, and one macrotask turn, run. */
export function flush(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** Resolve the pending writes with these indexes (all when omitted), then flush. */
export async function resolveWrites(pending: ReadonlyArray<PendingWrite>, indexes?: ReadonlyArray<number>): Promise<void> {
  for (const [index, write] of pending.entries()) {
    if (indexes === undefined || indexes.includes(index)) {write.resolve();}
  }
  await flush();
}

/** Watch a promise without awaiting it: `state.settled` turns true once it resolves or rejects. */
export function track<T>(promise: Promise<T>) {
  const state: { settled: boolean; value?: T; error?: unknown } = { settled: false };
  promise.then(
    (value) => {
      state.settled = true;
      state.value = value;
    },
    (error: unknown) => {
      state.settled = true;
      state.error = error;
    },
  );
  return state;
}
