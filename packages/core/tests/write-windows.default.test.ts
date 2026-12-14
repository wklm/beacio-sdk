// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeInWindows } from '../src/write-windows';
import { chunksOf, deferredTarget, flush, resolveWrites, track } from './__testsupport__/windowed-target';

// The default window comes from detection at the call: 16 only when the beacio extension is active on the
// page (navigator.beacio.__beacio) AND its page-visible state says it takes overlapping writes together
// (window.__beacio.windowedWrites === true), else 1: other browsers refuse a GATT write while another is pending,
// and an extension without the flag answers overlapping writes one message each. A version cannot tell builds
// of one release apart, so the flag is the only key. This file runs in Node, with no window and no document, as
// server-side rendering does; the markers are stubbed per test.

afterEach(() => {
  vi.unstubAllGlobals();
});

/** How many writes the first window of a 40-chunk run issues before any settles; then lets the run finish. */
async function firstWindowOf(window?: number): Promise<number> {
  const { target, pending, writeValueWithoutResponse } = deferredTarget();
  const run = track(writeInWindows(target, chunksOf(40), window === undefined ? {} : { window }));
  await flush();
  const issued = writeValueWithoutResponse.mock.calls.length;
  while (!run.settled) {await resolveWrites(pending);}
  expect(run.value).toEqual({ chunksWritten: 40, bytesWritten: 160 });
  return issued;
}

/** The extension's page-visible state as the extension publishes it, with `extra` fields. */
function publishedState(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { status: 'installed', version: '2.2.2', extensionId: '', ...extra };
}

/** The extension active on the page, publishing `state` on window.__beacio. */
function activeExtension(state: Record<string, unknown>): void {
  vi.stubGlobal('navigator', { beacio: { __beacio: true } });
  vi.stubGlobal('window', { __beacio: state });
}

describe('writeInWindows: the default window', () => {
  it('is 1 with no window and no document (server-side rendering)', async () => {
    expect(typeof window).toBe('undefined');
    expect(typeof document).toBe('undefined');
    expect(await firstWindowOf()).toBe(1);
  });

  it('is 16 with the extension active and windowedWrites: true', async () => {
    activeExtension(publishedState({ windowedWrites: true }));
    expect(await firstWindowOf()).toBe(16);
  });

  it("is 1 with an active extension that publishes no flag: today's state, version 2.2.2 included", async () => {
    activeExtension(publishedState());
    expect(await firstWindowOf()).toBe(1);
  });

  it.each([false, 'true', 1, {}, null])('is 1 with windowedWrites %j: only true counts', async (flag) => {
    activeExtension(publishedState({ windowedWrites: flag }));
    expect(await firstWindowOf()).toBe(1);
  });

  it('is 1 with windowedWrites: true but the extension not active', async () => {
    vi.stubGlobal('window', { __beacio: publishedState({ windowedWrites: true }) });
    expect(await firstWindowOf()).toBe(1);
  });

  it('is 1, and the call goes on, when reading a marker throws', async () => {
    const throwing = (): never => {
      throw new Error('a getter that throws');
    };
    vi.stubGlobal('navigator', { beacio: { __beacio: true } });
    vi.stubGlobal('window', Object.defineProperty({}, '__beacio', { get: throwing }));
    expect(await firstWindowOf()).toBe(1);

    vi.stubGlobal('window', { __beacio: Object.defineProperty(publishedState(), 'windowedWrites', { get: throwing }) });
    expect(await firstWindowOf()).toBe(1);

    vi.stubGlobal('window', { __beacio: publishedState({ windowedWrites: true }) });
    vi.stubGlobal('navigator', Object.defineProperty({}, 'beacio', { get: throwing }));
    expect(await firstWindowOf()).toBe(1);
  });

  it('is read at each call, not when the module loads', async () => {
    expect(await firstWindowOf()).toBe(1);
    activeExtension(publishedState({ windowedWrites: true }));
    expect(await firstWindowOf()).toBe(16);
    activeExtension(publishedState());
    expect(await firstWindowOf()).toBe(1);
    activeExtension(publishedState({ windowedWrites: true }));
    expect(await firstWindowOf()).toBe(16);
    vi.unstubAllGlobals();
    expect(await firstWindowOf()).toBe(1);
  });

  it('gives way to an explicit window, with the flag or without it', async () => {
    expect(await firstWindowOf(8)).toBe(8);
    activeExtension(publishedState());
    expect(await firstWindowOf(8)).toBe(8);
    activeExtension(publishedState({ windowedWrites: true }));
    expect(await firstWindowOf(1)).toBe(1);
    expect(await firstWindowOf(32)).toBe(32);
  });
});
