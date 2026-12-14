import { expect, expectTypeOf, it } from 'vitest';
import { writeInWindows } from '../src/write-windows';
import type { WindowedWriteTarget, WindowOutcome, WindowSize, WriteInWindowsOptions, WriteInWindowsProgress, WriteInWindowsResult } from '../src/write-windows';
// @ts-expect-error TS2459 the window minter is module-private: no other module can brand a number
import type { windowSize } from '../src/write-windows';

// tsc -p packages/core/tests/tsconfig.json (part of npm run typecheck) checks the @ts-expect-error rows; Vitest
// does not type-check. tsc reports TS2578 when the line under a directive has no error; the code in each
// directive is the one tsc reports there without it. What they give: a plain number is not a WindowSize and
// only write-windows.ts mints one; a WindowOutcome has exactly five kinds and a switch that misses one is a
// compile error; the progress, the result and the options are readonly; the target is the standard method.
type _Minter = typeof windowSize;

it('brands the window, closes the outcome union, and keeps the options and the result readonly', () => {
  // Not called: compile-time rows only.
  const fixtures = (
    progress: WriteInWindowsProgress,
    result: WriteInWindowsResult,
    options: WriteInWindowsOptions,
    characteristic: BluetoothRemoteGATTCharacteristic,
  ) => {
    // @ts-expect-error TS2322 a plain number is not a validated window
    const size: WindowSize = 16;
    void size;

    // @ts-expect-error TS2322 no sixth kind of outcome
    const retry: WindowOutcome = { kind: 'retry' };
    void retry;

    const exhaustive = (value: WindowOutcome): never => {
      switch (value.kind) {
        case 'next':
        case 'done':
        case 'rejected':
        case 'disconnected':
        case 'aborted':
          throw new Error(value.kind);
        default:
          return value;
      }
    };
    const missesAborted = (value: WindowOutcome): never => {
      switch (value.kind) {
        case 'next':
        case 'done':
        case 'rejected':
        case 'disconnected':
          throw new Error(value.kind);
        default:
          // @ts-expect-error TS2322 'aborted' is not handled, so value is not never
          return value;
      }
    };
    void exhaustive;
    void missesAborted;

    // @ts-expect-error TS2540 progress is readonly
    progress.chunksWritten = 1;
    // @ts-expect-error TS2540 the result is readonly
    result.bytesWritten = 1;
    // @ts-expect-error TS2540 the options are readonly
    options.window = 2;

    void writeInWindows(characteristic, []);
    void writeInWindows({ writeValueWithoutResponse: (_value: BufferSource) => Promise.resolve() }, []);
    const withResponseOnly = { writeValueWithResponse: (_value: BufferSource) => Promise.resolve() };
    // @ts-expect-error TS2345 a target needs writeValueWithoutResponse
    void writeInWindows(withResponseOnly, []);
    // @ts-expect-error TS2322 chunks are BufferSources
    void writeInWindows(characteristic, ['text']);
  };
  void fixtures;

  expectTypeOf<WindowedWriteTarget>().toEqualTypeOf<Pick<BluetoothRemoteGATTCharacteristic, 'writeValueWithoutResponse'>>();
  expectTypeOf<WriteInWindowsResult>().toEqualTypeOf<WriteInWindowsProgress>();
  expectTypeOf(writeInWindows).returns.toEqualTypeOf<Promise<WriteInWindowsResult>>();
  expect(typeof writeInWindows).toBe('function');
});
