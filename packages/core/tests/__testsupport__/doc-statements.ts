/**
 * A check that a document states given facts, for docs that must say what core does. Users:
 * tests/readme-error-exceptions.test.ts (README.md) and row Q1 of
 * packages/mcp/test/resources-match-core.test.ts (the served beacio://errors text).
 *
 * A statement is a list of patterns that one unit (a sentence, or a line) must all match. It
 * matches words and follows no meaning: a unit that holds every pattern passes whatever else it
 * says, and one that says the same in other words fails. So each user also feeds it HEAD's text
 * from before the abort-on-disconnect fix (every statement reported) and a text that states them (none reported).
 */

/** Statement name to the patterns one unit must all match. */
export type Statements = Readonly<Record<string, ReadonlyArray<RegExp>>>;

const HEADING = /^(#{1,6}) /;
const FENCE = /^```/;

/**
 * What README.md and beacio://errors both state. Core does not reject every call with a
 * BeacioError, and the docs name some of the raw errors without claiming to name them all:
 * - an aborted connect() or connectWithRetry() rejects with an AbortError DOMException
 *   (src/device-link.ts failure(); src/errors.ts withRetryUntil);
 * - a call on a service that requestDevice() did not declare rejects with a SecurityError
 *   DOMException (src/device-gatt-cache.ts undeclaredServiceError; row AC3 of
 *   tests/device.errors.test.ts);
 * - a read() or write() on a connected device whose service or characteristic name resolveUUID()
 *   refuses rejects with that TypeError: DeviceGattCache.getCharacteristic() calls charKey()
 *   before its try, and read() and WriteChunker.write() await it before theirs. In
 *   Beacio.requestDevice() the option normalising runs inside the try, and BeacioError.from maps
 *   a TypeError to INVALID_PARAMETER. tests/readme-error-exceptions.test.ts drives both.
 */
export const NOT_EVERY_ERROR: Statements = {
  'not every error is a BeacioError': [/\bnot every error\b/i, /`BeacioError`/],
  'the list of raw errors is not complete': [/\bthe list is not complete\b/],
};
export const ABORTED_CONNECT: Statements = {
  'an aborted connect() or connectWithRetry() rejects with AbortError': [
    /\baborted\b/,
    /`connect\(\)`/,
    /`connectWithRetry\(\)`/,
    /`AbortError`/,
  ],
  'the AbortError is a DOMException': [/`DOMException`/, /`AbortError`/],
  'cause: disconnect() before it completes': [/\baborted\b/, /`disconnect\(\)`/, /\bbefore it completes\b/],
  'cause: a gatt.connect() AbortError, passed through unchanged': [
    /`gatt\.connect\(\)`/,
    /`AbortError`/,
    /\bpassed through unchanged\b/,
  ],
  'test for it with isAbortError(err)': [/`isAbortError\(err\)`/],
};
export const UNDECLARED_SERVICE: Statements = {
  'a call on a service requestDevice() did not declare rejects with SecurityError': [
    /`SecurityError`/,
    /`requestDevice\(\)`/,
    /\bdid not declare\b/,
  ],
  'the SecurityError is a DOMException': [/`DOMException`/, /`SecurityError`/],
  'its message names the service to add to optionalServices': [/\bmessage\b/, /`optionalServices`/],
};
export const UNRESOLVED_NAME: Statements = {
  'a read() or write() with a name that is neither a UUID nor a SIG name rejects with TypeError': [
    /`read\(\)`/,
    /`write\(\)`/,
    /\bconnected device\b/,
    /\bneither a UUID nor a known Bluetooth SIG name\b/,
    /`TypeError`/,
  ],
  'in requestDevice() options such a name rejects with INVALID_PARAMETER': [
    /`requestDevice\(\)` options\b/,
    /`INVALID_PARAMETER`/,
  ],
};
/**
 * A unit that holds the words "errors are" and `BeacioError`, whatever qualifier it carries:
 * round 1's "except as follows" and "(exceptions below)" still framed a short list as every
 * exception, so a qualifier no longer exempts the unit.
 */
export const ALL_BEACIO_ERRORS: Statements = {
  'says errors are `BeacioError`s': [/\berrors are\b/i, /`BeacioError`/],
};

/** A code-table line for INVALID_PARAMETER (README.md's backticked cell, or beacio://errors' plain one). */
const INVALID_PARAMETER_CELL = /^\| `?INVALID_PARAMETER`? \|/;
/** An INVALID_PARAMETER row that holds "UUID in requestDevice() options". */
export const UUID_IN_REQUEST_OPTIONS: Statements = {
  'the INVALID_PARAMETER row scopes a malformed UUID to requestDevice() options': [
    INVALID_PARAMETER_CELL,
    /\bUUID in `?requestDevice\(\)`? options\b/,
  ],
};
/** An INVALID_PARAMETER row with a word UUID that "in requestDevice() options" does not follow. */
export const UUID_OUTSIDE_REQUEST_OPTIONS: Statements = {
  'the INVALID_PARAMETER row names a UUID outside requestDevice() options': [
    INVALID_PARAMETER_CELL,
    /\bUUID\b(?! in `?requestDevice\(\)`? options)/,
  ],
};

/**
 * The lines after `heading` up to the next heading of its level or above; a `#` line inside a
 * code fence is not a heading. Throws unless exactly one line is `heading`, so a missing section
 * fails the caller's check instead of passing it.
 */
export function sectionUnder(markdown: string, heading: string): string {
  const level = HEADING.exec(heading)?.[1].length;
  if (level === undefined) {throw new Error(`not a heading: ${heading}`);}
  const lines = markdown.split('\n');
  const starts = lines.flatMap((line, i) => (line === heading ? [i] : []));
  if (starts.length !== 1) {throw new Error(`${starts.length} lines read ${heading}`);}
  const out: Array<string> = [];
  let fenced = false;
  for (const line of lines.slice(starts[0] + 1)) {
    if (FENCE.test(line)) {fenced = !fenced;}
    const next = fenced ? null : HEADING.exec(line);
    if (next && next[1].length <= level) {break;}
    out.push(line);
  }
  return out.join('\n');
}

/** `markdown` without its fenced code blocks. */
export function prose(markdown: string): string {
  return markdown.replaceAll(/^```[^\n]*\n[\s\S]*?^```[^\n]*$/gm, '');
}

/** Sentences: the text split after a `.` or `:` that whitespace follows, outside inline code. */
export function sentences(text: string): Array<string> {
  const out: Array<string> = [];
  let current = '';
  for (const chunk of text.match(/`[^`\n]*`|[^`]+|`/g) ?? []) {
    if (chunk.startsWith('`')) {
      current += chunk;
      continue;
    }
    const [first, ...rest] = chunk.split(/(?<=[.:])\s+/);
    current += first;
    for (const part of rest) {
      out.push(current);
      current = part;
    }
  }
  out.push(current);
  return out.map((s) => s.trim()).filter((s) => s.length > 0);
}

const holds = (units: ReadonlyArray<string>, patterns: ReadonlyArray<RegExp>): boolean =>
  units.some((unit) => patterns.every((p) => p.test(unit)));

/**
 * The names of `required` statements that no unit holds, in order, then the names of `banned`
 * statements that some unit holds. Throws on a pattern with the g or y flag, whose test() would
 * carry lastIndex from one unit to the next.
 */
export function statementGaps(units: ReadonlyArray<string>, required: Statements, banned: Statements = {}): Array<string> {
  const sticky = [...Object.values(required), ...Object.values(banned)].flat().filter((p) => p.global || p.sticky);
  if (sticky.length > 0) {throw new Error(`g or y flag on ${sticky.join(', ')}`);}
  return [
    ...Object.entries(required)
      .filter(([, patterns]) => !holds(units, patterns))
      .map(([name]) => name),
    ...Object.entries(banned)
      .filter(([, patterns]) => holds(units, patterns))
      .map(([name]) => name),
  ];
}
