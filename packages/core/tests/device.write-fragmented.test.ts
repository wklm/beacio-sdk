import { describe, expect, it } from 'vitest';
import { createConnectedDevice } from './__testsupport__/device-fixture';

// WriteChunker owns the without-response stride. The serial-pipe profiles (Nordic UART,
// HM-10) only forward to writeFragmented via BaseProfile.sendChunked, so fragmentation is tested
// here. A derived stride never exceeds the W3C §6.4 512-byte attribute value cap, because
// the polyfill rejects any longer write value with InvalidModificationError.
describe('BeacioDevice.writeFragmented without-response stride', () => {
  type Limits = { withResponse: number | null; withoutResponse: number | null; mtu: number | null };

  // With no timeoutMs the chunk loop is pure microtask, so a zero stride would spin forever and
  // Vitest's timeout could never fire: reject after 1000 GATT writes so such a bug fails fast.
  async function connectedWithLimits(limits: Limits) {
    const harness = createConnectedDevice({ getWriteLimits: async () => limits });
    let writes = 0;
    harness.writeValueWithoutResponse.mockImplementation(() => {
      writes += 1;
      return writes > 1000 ? Promise.reject(new Error('chunk stride did not advance')) : Promise.resolve();
    });
    await harness.device.connect();
    return harness;
  }

  function writtenChunks(harness: ReturnType<typeof createConnectedDevice>): Array<Array<number>> {
    return harness.writeValueWithoutResponse.mock.calls.map((call) => Array.from(call[0] as Uint8Array));
  }

  const strideCases: Array<[string, Limits, number, Array<number>]> = [
    ['withoutResponse 0 is not a stride: 20-byte fallback', { withResponse: null, withoutResponse: 0, mtu: null }, 45, [20, 20, 5]],
    ['no withoutResponse limit: mtu - 3', { withResponse: null, withoutResponse: null, mtu: 50 }, 100, [47, 47, 6]],
    ['no limits at all: 20-byte fallback', { withResponse: null, withoutResponse: null, mtu: null }, 45, [20, 20, 5]],
    ['the withoutResponse limit, not withResponse', { withResponse: 100, withoutResponse: 4, mtu: 50 }, 9, [4, 4, 1]],
    ['a withoutResponse limit of exactly 512', { withResponse: null, withoutResponse: 512, mtu: null }, 600, [512, 88]],
    ['a withoutResponse limit above 512: the 512-byte attribute cap', { withResponse: null, withoutResponse: 524, mtu: 527 }, 1100, [512, 512, 76]],
    ['no withoutResponse limit and mtu above 515: the 512-byte attribute cap', { withResponse: null, withoutResponse: null, mtu: 600 }, 1100, [512, 512, 76]],
  ];

  it.each(strideCases)('derives the stride from %s', async (_name, limits, length, sizes) => {
    const harness = await connectedWithLimits(limits);
    const payload = Uint8Array.from({ length }, (_, index) => index);

    const result = await harness.device.writeFragmented('heart_rate', 'heart_rate_measurement', payload, {
      mode: 'without-response',
    });

    const chunks = writtenChunks(harness);
    expect(chunks.map((chunk) => chunk.length)).toEqual(sizes);
    expect(chunks.flat()).toEqual(Array.from(payload));
    expect(harness.writeValueWithResponse).not.toHaveBeenCalled();
    expect(result).toEqual({
      bytesWritten: length,
      totalBytes: length,
      chunkSize: sizes[0],
      chunkCount: sizes.length,
      retryCount: 0,
    });
  }, 2000);

  it('writes only the bytes inside a typed-array view window', async () => {
    const harness = await connectedWithLimits({ withResponse: null, withoutResponse: 20, mtu: null });
    const view = new Uint8Array(new Uint8Array([0, 1, 2, 3, 4, 5]).buffer, 2, 3);

    const result = await harness.device.writeFragmented('heart_rate', 'heart_rate_measurement', view, {
      mode: 'without-response',
    });

    expect(writtenChunks(harness)).toEqual([[2, 3, 4]]);
    expect(result).toEqual({ bytesWritten: 3, totalBytes: 3, chunkSize: 20, chunkCount: 1, retryCount: 0 });
  });

  it('accepts a raw ArrayBuffer payload', async () => {
    const harness = await connectedWithLimits({ withResponse: null, withoutResponse: 20, mtu: null });

    const result = await harness.device.writeFragmented(
      'heart_rate',
      'heart_rate_measurement',
      new Uint8Array([10, 20, 30]).buffer,
      { mode: 'without-response' },
    );

    expect(writtenChunks(harness)).toEqual([[10, 20, 30]]);
    expect(result).toEqual({ bytesWritten: 3, totalBytes: 3, chunkSize: 20, chunkCount: 1, retryCount: 0 });
  });

  it('writes nothing for an empty payload', async () => {
    const harness = await connectedWithLimits({ withResponse: null, withoutResponse: 20, mtu: null });

    const result = await harness.device.writeFragmented('heart_rate', 'heart_rate_measurement', new Uint8Array([]), {
      mode: 'without-response',
    });

    expect(harness.writeValueWithoutResponse).not.toHaveBeenCalled();
    expect(harness.writeValueWithResponse).not.toHaveBeenCalled();
    expect(result).toEqual({ bytesWritten: 0, totalBytes: 0, chunkSize: 0, chunkCount: 0, retryCount: 0 });
  });

  // The cap also applies to caller input. A stride above 512 cannot be carried by any
  // conforming transport, so an explicit chunkSize or mtu above the cap is capped, not passed on.
  const explicitCases: Array<[string, { chunkSize?: number; mtu?: number }, Limits]> = [
    ['an explicit chunkSize above 512', { chunkSize: 600 }, { withResponse: null, withoutResponse: 20, mtu: null }],
    ['an explicit mtu above 515', { mtu: 600 }, { withResponse: null, withoutResponse: 20, mtu: null }],
  ];

  it.each(explicitCases)('caps %s at 512 in writeFragmented', async (_name, explicit, limits) => {
    const harness = await connectedWithLimits(limits);
    const payload = Uint8Array.from({ length: 1100 }, (_, index) => index % 256);

    const result = await harness.device.writeFragmented('heart_rate', 'heart_rate_measurement', payload, {
      mode: 'without-response',
      ...explicit,
    });

    const chunks = writtenChunks(harness);
    expect(chunks.map((chunk) => chunk.length)).toEqual([512, 512, 76]);
    expect(chunks.flat()).toEqual(Array.from(payload));
    expect(result).toEqual({ bytesWritten: 1100, totalBytes: 1100, chunkSize: 512, chunkCount: 3, retryCount: 0 });
  });

  it('keeps an explicit chunkSize or mtu at or below the cap unchanged', async () => {
    const harness = await connectedWithLimits({ withResponse: null, withoutResponse: 20, mtu: null });
    const payload = Uint8Array.from({ length: 600 }, (_, index) => index % 256);

    const bySize = await harness.device.writeFragmented('heart_rate', 'heart_rate_measurement', payload, {
      mode: 'without-response',
      chunkSize: 512,
    });
    const byMtu = await harness.device.writeFragmented('heart_rate', 'heart_rate_measurement', payload, {
      mode: 'without-response',
      mtu: 515,
    });

    expect(bySize.chunkSize).toBe(512);
    expect(byMtu.chunkSize).toBe(512);
    expect(writtenChunks(harness).map((chunk) => chunk.length)).toEqual([512, 88, 512, 88]);
  });

  it('still rejects a non-integer explicit chunkSize above 512 with INVALID_PARAMETER', async () => {
    const harness = await connectedWithLimits({ withResponse: null, withoutResponse: 20, mtu: null });

    await expect(
      harness.device.writeFragmented('heart_rate', 'heart_rate_measurement', new Uint8Array(600), {
        mode: 'without-response',
        chunkSize: 600.5,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_PARAMETER' });
    expect(harness.writeValueWithoutResponse).not.toHaveBeenCalled();
  });

  it('writeAuto fragments a 550-byte payload under an explicit chunkSize above 512', async () => {
    const harness = await connectedWithLimits({ withResponse: null, withoutResponse: 20, mtu: null });
    const payload = Uint8Array.from({ length: 550 }, (_, index) => index % 256);

    const result = await harness.device.writeAuto('heart_rate', 'heart_rate_measurement', payload, {
      mode: 'without-response',
      chunkSize: 1024,
    });

    expect(writtenChunks(harness).map((chunk) => chunk.length)).toEqual([512, 38]);
    expect(result).toMatchObject({ bytesWritten: 550, chunkSize: 512, chunkCount: 2, fragmented: true });
  });

  it('writeLarge caps a with-response stride from a reported limit above 512', async () => {
    const harness = await connectedWithLimits({ withResponse: 700, withoutResponse: null, mtu: null });
    const payload = Uint8Array.from({ length: 1100 }, (_, index) => index % 256);

    const result = await harness.device.writeLarge('heart_rate', 'heart_rate_measurement', payload);

    const chunks = harness.writeValueWithResponse.mock.calls.map((call) => Array.from(call[0] as Uint8Array));
    expect(chunks.map((chunk) => chunk.length)).toEqual([512, 512, 76]);
    expect(chunks.flat()).toEqual(Array.from(payload));
    expect(harness.writeValueWithoutResponse).not.toHaveBeenCalled();
    expect(result).toEqual({ bytesWritten: 1100, totalBytes: 1100, chunkSize: 512, chunkCount: 3 });
  });

  it('caps an infinite reported limit at 512 rather than rejecting it', async () => {
    const harness = await connectedWithLimits({ withResponse: null, withoutResponse: Number.POSITIVE_INFINITY, mtu: null });

    const result = await harness.device.writeFragmented('heart_rate', 'heart_rate_measurement', new Uint8Array(600), {
      mode: 'without-response',
    });

    expect(writtenChunks(harness).map((chunk) => chunk.length)).toEqual([512, 88]);
    expect(result.chunkSize).toBe(512);
  });

  it('writeAuto fragments a payload above 512 bytes even when the reported limit is larger', async () => {
    const harness = await connectedWithLimits({ withResponse: null, withoutResponse: 600, mtu: 603 });
    const payload = Uint8Array.from({ length: 600 }, (_, index) => index % 256);

    const result = await harness.device.writeAuto('heart_rate', 'heart_rate_measurement', payload, {
      mode: 'without-response',
    });

    const chunks = writtenChunks(harness);
    expect(chunks.map((chunk) => chunk.length)).toEqual([512, 88]);
    expect(chunks.flat()).toEqual(Array.from(payload));
    expect(result).toEqual({
      bytesWritten: 600,
      totalBytes: 600,
      chunkSize: 512,
      chunkCount: 2,
      retryCount: 0,
      fragmented: true,
    });
  });
});
