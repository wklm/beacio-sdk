/**
 * README.md (in the npm tarball and the SDK mirror) said "All SDK errors are `BeacioError`
 * instances", but core rejects some calls with a raw error: an aborted connect() or
 * connectWithRetry() with an AbortError DOMException, a call on a service that requestDevice() did
 * not declare with a SecurityError DOMException, and a read() or write() with an unresolvable name
 * with a TypeError (__testsupport__/doc-statements.ts names where). Each row below reads one README
 * section and lists the statements (doc-statements.ts) it lacks; the verdicts come from ../src.
 * The controls feed the same checks HEAD's text from before the abort-on-disconnect fix, round 1's frame, and a text
 * that states them.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Beacio, BeacioError, isAbortError } from '../src';
import { createConnectedDevice } from './__testsupport__/device-fixture';
import { ABORTED_CONNECT, ALL_BEACIO_ERRORS, NOT_EVERY_ERROR, UNDECLARED_SERVICE, UNRESOLVED_NAME, UUID_IN_REQUEST_OPTIONS, UUID_OUTSIDE_REQUEST_OPTIONS, prose, sectionUnder, sentences, statementGaps } from './__testsupport__/doc-statements';
import type { Statements } from './__testsupport__/doc-statements';

const README = join(__dirname, '..', 'README.md');

interface Row {
  readonly heading: string;
  /** The units the statements are matched in: sentences of the prose, lines, or both. */
  readonly units: (section: string) => Array<string>;
  readonly required: Statements;
  readonly banned: Statements;
}

const bySentence = (section: string): Array<string> => sentences(prose(section));
const byLine = (section: string): Array<string> => section.split('\n');
const bySentenceAndTableLine = (section: string): Array<string> => [
  ...bySentence(section),
  ...byLine(section).filter((line) => line.startsWith('|')),
];

const ROWS: ReadonlyArray<Row> = [
  {
    heading: '## Error handling',
    units: bySentenceAndTableLine,
    required: { ...NOT_EVERY_ERROR, ...ABORTED_CONNECT, ...UNDECLARED_SERVICE, ...UNRESOLVED_NAME, ...UUID_IN_REQUEST_OPTIONS },
    banned: { ...ALL_BEACIO_ERRORS, ...UUID_OUTSIDE_REQUEST_OPTIONS },
  },
  {
    heading: '### Utility functions',
    units: byLine,
    required: { 'an isAbortError(err) row naming AbortError': [/^\| `isAbortError\(err\)/, /`AbortError`/] },
    banned: {},
  },
];

const gaps = (row: Row, section: string): Array<string> => statementGaps(row.units(section), row.required, row.banned);
const expectedAll = (row: Row): Array<string> => [...Object.keys(row.required), ...Object.keys(row.banned)];

/**
 * Excerpts of HEAD's sections before that fix (packages/core/README.md), verbatim: each
 * section's prose, the first line of the error-handling example, the head and INVALID_PARAMETER
 * row of the error-code table, and two utility table rows.
 */
const BEFORE: Readonly<Record<string, string>> = {
  '## Error handling': [
    '`requestDevice()` still must run inside a user gesture on Safari iOS. If you call it during page load, inside `setTimeout`, or from a framework lifecycle hook, the SDK surfaces that failure as `PERMISSION_DENIED` and the suggestion points back to a click/tap handler.',
    '',
    'All SDK errors are `BeacioError` instances with a typed `code` and a human-readable `suggestion`:',
    '',
    '```typescript',
    "import { BeacioError } from '@beacio/core';",
    '```',
    '',
    '| Code | When |',
    '|------|------|',
    '| `INVALID_PARAMETER` | Invalid argument passed to an SDK method (e.g. negative timeout, malformed UUID) |',
  ].join('\n'),
  '### Utility functions': [
    '| Function | Description |',
    '|----------|-------------|',
    "| `detectPlatform(): Platform` | Returns `'ios-safari'`, `'chrome'`, or `'unsupported'` |",
    '| `withRetry(fn, options): Promise<T>` | Retry a BLE operation using `BeacioError` retry metadata |',
  ].join('\n'),
};

/** A text per section that states every row's statements. */
const STATED: Readonly<Record<string, string>> = {
  '## Error handling': [
    'The SDK reports most failures as a `BeacioError`, with a typed `code` and a human-readable `suggestion`:',
    '',
    'Not every error is a `BeacioError`, so check `err instanceof BeacioError` first, as above. Raw errors include these; the list is not complete:',
    '',
    '- An aborted `connect()` or `connectWithRetry()` rejects with an `AbortError` `DOMException`, as in Web Bluetooth. A connect is aborted when `disconnect()` is called before it completes, or when the underlying `gatt.connect()` rejects with `AbortError`, which is passed through unchanged. Test for it with `isAbortError(err)`.',
    '- A call such as `read()` or `write()` on a service that your `requestDevice()` options did not declare rejects with a `SecurityError` `DOMException`. Its message names the service to add to `optionalServices`.',
    '- A `read()` or `write()` on a connected device rejects with a `TypeError` when the service or characteristic is neither a UUID nor a known Bluetooth SIG name. In `requestDevice()` options, such a name rejects with `INVALID_PARAMETER`.',
    '',
    '| `INVALID_PARAMETER` | Invalid argument passed to an SDK method (e.g. negative timeout, malformed UUID in `requestDevice()` options) |',
  ].join('\n'),
  '### Utility functions': '| `isAbortError(err): boolean` | True for an `AbortError` `DOMException`, such as an aborted `connect()` |',
};

/** Round 1's README frame (rejected): it still presented the listed exceptions as all of them. */
const ROUND1_FRAME = [
  'SDK errors are `BeacioError` instances with a typed `code` and a human-readable `suggestion` (exceptions below):',
  'These cases reject with a raw `DOMException` instead of a `BeacioError`:',
].join('\n\n');

const NAVIGATOR = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
afterEach(() => {
  if (NAVIGATOR) {Object.defineProperty(globalThis, 'navigator', NAVIGATOR);}
  else {Reflect.deleteProperty(globalThis, 'navigator');}
});

/** How a call settled: the rejection's class, as the README bullets name it. */
const settled = (call: Promise<unknown>): Promise<string> =>
  call.then(
    () => 'resolved',
    (error: unknown) => (error instanceof BeacioError ? `BeacioError ${error.code}` : error instanceof TypeError ? 'TypeError' : String(error)),
  );

describe('README.md names raw errors core rejects with', () => {
  it('the verdicts: isAbortError reads an AbortError DOMException and not an Error named AbortError', () => {
    const abort = new DOMException('cancelled', 'AbortError');
    const named = Object.assign(new Error('cancelled'), { name: 'AbortError' });
    expect({ abort: isAbortError(abort), named: isAbortError(named) }).toEqual({ abort: true, named: false });
  });

  it('the verdicts: an unresolvable name rejects read() and write() with a TypeError, and requestDevice() options with INVALID_PARAMETER', async () => {
    const { device } = createConnectedDevice();
    await device.connect();
    const bytes = new Uint8Array([1]);
    const onDevice = await Promise.all([
      settled(device.read('totally_bogus', 'battery_level')),
      settled(device.read('battery_service', 'totally_bogus')),
      settled(device.write('totally_bogus', 'battery_level', bytes)),
      settled(device.write('battery_service', 'totally_bogus', bytes)),
    ]);
    const requestDevice = vi.fn();
    Object.defineProperty(globalThis, 'navigator', { configurable: true, writable: true, value: { bluetooth: { requestDevice } } });
    const inOptions = await settled(new Beacio().requestDevice({ filters: [{ services: ['totally_bogus'] }] }));
    expect({ onDevice, inOptions, forwarded: requestDevice.mock.calls.length }).toEqual({
      onDevice: ['TypeError', 'TypeError', 'TypeError', 'TypeError'],
      inOptions: 'BeacioError INVALID_PARAMETER',
      forwarded: 0,
    });
  });

  it.each(ROWS.map((row) => [row.heading, row] as const))('%s states it', (heading, row) => {
    expect(gaps(row, sectionUnder(readFileSync(README, 'utf8'), heading))).toEqual([]);
  });

  it('controls: HEAD text before the abort fix reports every statement; a text that states them reports none', () => {
    for (const row of ROWS) {
      expect({ row: row.heading, gaps: gaps(row, BEFORE[row.heading]) }).toEqual({ row: row.heading, gaps: expectedAll(row) });
      expect({ row: row.heading, gaps: gaps(row, STATED[row.heading]) }).toEqual({ row: row.heading, gaps: [] });
    }
    expect(statementGaps(bySentence(ROUND1_FRAME), NOT_EVERY_ERROR, ALL_BEACIO_ERRORS)).toEqual([
      ...Object.keys(NOT_EVERY_ERROR),
      ...Object.keys(ALL_BEACIO_ERRORS),
    ]);
  });

  it('controls: a missing or repeated heading throws, and a heading inside a code fence ends nothing', () => {
    expect(() => sectionUnder('## Other\ntext', '## Error handling')).toThrow(/0 lines read/);
    expect(() => sectionUnder('## Error handling\n## Error handling', '## Error handling')).toThrow(/2 lines read/);
    expect(sectionUnder('## Error handling\n```sh\n# comment\n```\nkept\n## Next\nnot kept', '## Error handling')).toBe(
      '```sh\n# comment\n```\nkept',
    );
  });
});
