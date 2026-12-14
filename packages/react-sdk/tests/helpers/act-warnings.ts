import type { Mock } from 'vitest';
import { format } from 'node:util';

// React's act() warnings fail the test that logged them.
//
// tests/setup.ts installs suiteConsoleError as console.error: a silent
// vi.fn() (components under test log expected errors) whose implementation,
// recordActWarning(), keeps every message that mentions `act(`: "An update to
// X inside a test was not wrapped in act(...)", "A suspended resource finished
// loading inside a test, but the event was not wrapped in act(...)", "You seem
// to have overlapping act() calls". Each one means a state update escaped
// act(), so the test only passed if React's scheduler happened to commit it
// before an assertion or a waitFor deadline. setup.ts's afterEach calls
// takeActWarnings() and asserts that none was logged. Fix the test at the
// source (render or update inside act(); see ./settle.tsx); never filter a
// warning out here.
//
// Two copies of the evidence are kept, and takeActWarnings() merges them:
// - the recorder's own list survives a test's vi.clearAllMocks();
// - the mock's call history survives a test replacing the implementation.
//
// The guard must not be switchable off. vi.spyOn(console, 'error') returns
// suiteConsoleError itself, so spy.mockImplementation(() => {}) or
// spy.mockRestore() would blind the recorder, and a later clearAllMocks()
// would then erase the only copy. So any test that replaces or removes the
// recorder, even briefly, fails in takeActWarnings(). console.error is already
// silent: assert on its calls instead of replacing it.

const ACT_WARNING = /\bact\(/;
const recorded: Array<string> = [];
let switchedOffBy: string | null = null;

/** console.error implementation for the suite: stay silent, but keep every act() warning. */
export function recordActWarning(...args: Array<unknown>): void {
  const message = format(...args);
  if (ACT_WARNING.test(message)) {recorded.push(message);}
}

/** The suite's console.error (installed by tests/setup.ts). */
export const suiteConsoleError: Mock = vi.fn(recordActWarning);

// Every mock method that replaces or drops the implementation marks the
// recorder as switched off; re-installing recordActWarning itself is allowed.
const mockImplementation = suiteConsoleError.mockImplementation.bind(suiteConsoleError);
const REPLACERS = [
  'mockImplementation',
  'mockImplementationOnce',
  'mockReturnValue',
  'mockReturnValueOnce',
  'mockResolvedValue',
  'mockResolvedValueOnce',
  'mockRejectedValue',
  'mockRejectedValueOnce',
  'mockReset',
  'mockRestore',
  'withImplementation',
] as const;
for (const name of REPLACERS) {
  const original = (suiteConsoleError[name] as (...args: Array<unknown>) => unknown).bind(suiteConsoleError);
  (suiteConsoleError as unknown as Record<string, unknown>)[name] = (...args: Array<unknown>) => {
    if (!(name === 'mockImplementation' && args[0] === recordActWarning)) {switchedOffBy ??= `console.error.${name}()`;}
    return original(...args);
  };
}

/** Re-install recordActWarning without marking the recorder as switched off (setup.ts hooks). */
export function rearmActRecorder(): void {
  mockImplementation(recordActWarning);
}

/**
 * Return and forget every act() warning logged since the last call: the
 * recorder's list merged with console.error's call history, which is cleared.
 * Throws if the test switched the recorder off, or replaced console.error,
 * since some warnings may then be invisible.
 */
export function takeActWarnings(): Array<string> {
  const errorMock = console.error;
  const fromCalls = suiteConsoleError.mock.calls
    .map((args: Array<unknown>) => format(...args))
    .filter((message: string) => ACT_WARNING.test(message));
  const warnings = [...new Set([...recorded.splice(0, recorded.length), ...fromCalls])];
  suiteConsoleError.mockClear();

  const offBy =
    errorMock !== suiteConsoleError
      ? 'reassigning console.error'
      : (switchedOffBy ??
        (suiteConsoleError.getMockImplementation() === recordActWarning ? null : 'vi.resetAllMocks()'));
  switchedOffBy = null;
  if (offBy) {
    const seen = warnings.length ? ` act() warnings it did log: ${JSON.stringify(warnings)}` : '';
    throw new Error(
      `this test switched off console.error's act() recorder (${offBy}), so act() warnings logged after that may be invisible. console.error is already a silent mock: assert on its calls instead of replacing it.${seen}`,
    );
  }
  return warnings;
}
