import { parseSource, syntaxDiagnostics } from '../../core/tests/__testsupport__/typescript.mjs';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ClassDeclaration} from 'typescript/ast';
import { isClassDeclaration, isPropertyDeclaration } from 'typescript/ast';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { BluetoothUUID, isAbortError, resolveUUID } from '@beacio/core';
import { registerResources } from '../src/resources/index.js';
import { ABORTED_CONNECT, ALL_BEACIO_ERRORS, NOT_EVERY_ERROR, UNDECLARED_SERVICE, UNRESOLVED_NAME, UUID_IN_REQUEST_OPTIONS, UUID_OUTSIDE_REQUEST_OPTIONS, sectionUnder, sentences, statementGaps } from '../../core/tests/__testsupport__/doc-statements';
import type { Statements } from '../../core/tests/__testsupport__/doc-statements';

// The MCP resources once offered UUID names that no beacio resolver accepts
// (`generic_access (gap)`) and typed BeacioDevice.name, which core sets to null,
// as `string | undefined`. Agents copy both, into a call that throws TypeError
// or a null check that never matches. So the names come from the text the
// server serves and the verdicts from @beacio/core (its resolvers and its own
// declaration of `name`): neither side of a check is a hand-written copy.

const CORE_DEVICE = join(import.meta.dirname, '..', '..', 'core', 'src', 'device.ts');
const SERVICES = '## Services (16-bit)';
const CHARACTERISTICS = '## Characteristics (16-bit)';

interface Row {
  names: Array<string>;
  uuid: string;
}

// The text the server serves for `uri`, read the way resource-scheme.test.ts reads it.
async function served(uri: string): Promise<string> {
  const server = new McpServer({ name: 'test', version: '0.0.0' });
  registerResources(server);
  const registry = (server as unknown as {
    _registeredResources: Record<
      string,
      { name: string; readCallback: () => Promise<{ contents: Array<{ text: string }> }> }
    >;
  })._registeredResources;
  const matches = Object.values(registry).filter((r) => r.name === uri);
  if (matches.length !== 1) {throw new Error(`${matches.length} resources registered as ${uri}`);}
  return (await matches[0].readCallback()).contents[0].text;
}

// The rows of the `| Name | UUID | Hex |` table under `heading`. A missing or
// empty table, or a row of another shape, throws: the check cannot pass on nothing.
function rows(text: string, heading: string): Array<Row> {
  const sections = text.split(/^(?=## )/m).filter((section) => section.startsWith(`${heading}\n`));
  const lines = sections.flatMap((section) => section.split('\n')).filter((line) => line.startsWith('|')).slice(2);
  if (sections.length !== 1 || lines.length === 0) {throw new Error(`no single table under ${heading}`);}
  return lines.map((line) => {
    const row = /^\| (.+) \| ([0-9a-f-]{36}) \| 0x[0-9A-F]+ \|$/.exec(line);
    if (row === null) {throw new Error(`not a | name | uuid | hex | row: ${line}`);}
    return { names: row[1].split(/[\s()]+/).filter(Boolean), uuid: row[2] };
  });
}

// The names that do not resolve to their row's UUID under BOTH resolveUUID with
// the table's kind (what device.read runs) and the table's §7.1 getter (the exact
// registry lookup navigator.bluetooth and the Swift resolver apply). resolveUUID
// alone passes a wrong name: it fuzzes `heartRate`.
function unresolved(
  table: Array<Row>,
  getter: (name: string) => string,
  kind: 'service' | 'characteristic',
): Array<string> {
  const lookup = (resolve: (name: string) => string, name: string): string | null => {
    try {
      return resolve(name);
    } catch {
      return null;
    }
  };
  return table.flatMap(({ names, uuid }) =>
    names.filter((name) => lookup((n) => resolveUUID(n, kind), name) !== uuid || lookup(getter, name) !== uuid),
  );
}

// The type written on `cls.prop` in `source`, read from its syntax tree.
function declaredType(source: string, cls: string, prop: string): string {
  const file = parseSource('source.ts', source);
  const types = file.statements
    .filter((node): node is ClassDeclaration => isClassDeclaration(node) && node.name?.text === cls)
    .flatMap((node) => node.members.filter(isPropertyDeclaration))
    .filter((member) => member.name.getText(file) === prop)
    .flatMap((member) => (member.type ? [member.type.getText(file)] : []));
  if (types.length !== 1) {throw new Error(`${types.length} typed declarations of ${cls}.${prop}`);}
  return types[0];
}

// A union's members, order-free: `string | null` -> ['null', 'string'].
const union = (type: string): Array<string> => type.split('|').map((member) => member.trim()).sort();

// Row Q1: @beacio/core rejects some calls with a raw error, not a BeacioError: an aborted
// connect() or connectWithRetry() with an AbortError DOMException, a call on an undeclared service
// with a SecurityError DOMException, and a read() or write() with an unresolvable name with a
// TypeError. So the beacio://errors intro (the text above its code table) must name them, must say
// that its list is not complete, and must not say that errors are BeacioErrors. Row Q2: the code
// table's INVALID_PARAMETER line must hold "UUID in requestDevice() options" and no other word
// UUID. The statements come from the shared abort-fix sets in core's
// tests/__testsupport__/doc-statements.ts (README.md states the same), plus the one below. They
// match words, not meaning (see that file's header).
const ERRORS_TITLE = '# BeacioError Code Reference';
const ERRORS_TABLE = '| Code | Cause | Retriable | Suggestion |';
const ERRORS_INTRO: Statements = {
  ...NOT_EVERY_ERROR,
  ...ABORTED_CONNECT,
  ...UNDECLARED_SERVICE,
  ...UNRESOLVED_NAME,
  'Each `BeacioError` has': [/^Each `BeacioError` has\b/],
};

// The sentences between the title and the code table; a missing title or table throws.
function introSentences(text: string): Array<string> {
  const end = text.indexOf(`\n${ERRORS_TABLE}`);
  if (end < 0) {throw new Error('no code table in beacio://errors');}
  return sentences(sectionUnder(text.slice(0, end), ERRORS_TITLE));
}
const introGaps = (text: string): Array<string> => statementGaps(introSentences(text), ERRORS_INTRO, ALL_BEACIO_ERRORS);
const intro = (...lines: Array<string>): string => [ERRORS_TITLE, '', ...lines, '', ERRORS_TABLE].join('\n');
// Q2: the code-table lines; their gaps are the INVALID_PARAMETER row's.
const tableGaps = (text: string): Array<string> =>
  statementGaps(
    text.split('\n').filter((line) => line.startsWith('|')),
    UUID_IN_REQUEST_OPTIONS,
    UUID_OUTSIDE_REQUEST_OPTIONS,
  );

describe('beacio:// resources agree with @beacio/core', () => {
  it('the error example copies as complete TypeScript from the served Markdown', async () => {
    const text = await served('beacio://errors');
    const sample = /^```typescript\n([\s\S]+?)^```$/m.exec(text)?.[1];
    if (!sample) {throw new Error('Expected a complete fenced error example');}
    expect(syntaxDiagnostics('battery.ts', sample)).toEqual([]);
    expect(syntaxDiagnostics('broken.ts', sample + '}').length).toBeGreaterThan(0);
  });

  it("every name in the beacio://uuids tables resolves to its row's UUID", async () => {
    const text = await served('beacio://uuids');
    expect({
      services: unresolved(rows(text, SERVICES), BluetoothUUID.getService, 'service'),
      characteristics: unresolved(rows(text, CHARACTERISTICS), BluetoothUUID.getCharacteristic, 'characteristic'),
    }).toEqual({ services: [], characteristics: [] });
  });

  it('controls: the pre-#929 rows fail on the bare alias and only on it', () => {
    const table = (heading: string, ...lines: Array<string>): string =>
      [heading, '| Name | UUID | Hex |', '|------|------|-----|', ...lines].join('\n');
    const services = table(SERVICES, '| generic_access (gap) | 00001800-0000-1000-8000-00805f9b34fb | 0x1800 |');
    const characteristics = table(
      CHARACTERISTICS,
      '| device_name | 00002a00-0000-1000-8000-00805f9b34fb | 0x2A00 |',
      '| gap.device_name | 00002a00-0000-1000-8000-00805f9b34fb | 0x2A00 |',
    );
    expect({
      services: unresolved(rows(services, SERVICES), BluetoothUUID.getService, 'service'),
      characteristics: unresolved(rows(characteristics, CHARACTERISTICS), BluetoothUUID.getCharacteristic, 'characteristic'),
    }).toEqual({ services: ['gap'], characteristics: ['device_name'] });
  });

  it('beacio://docs/api and beacio://schema type BeacioDevice.name as core declares it', async () => {
    const core = union(declaredType(readFileSync(CORE_DEVICE, 'utf8'), 'BeacioDevice', 'name'));
    const api = /^device\.name: (.+)$/m.exec(await served('beacio://docs/api'));
    if (api === null) {throw new Error('beacio://docs/api no longer documents device.name');}
    const schema = declaredType(await served('beacio://schema'), 'BeacioDevice', 'name');
    expect({ api: union(api[1]), schema: union(schema) }).toEqual({ api: core, schema: core });
  });

  it('Q1: beacio://errors names raw errors @beacio/core rejects with', async () => {
    expect(isAbortError(new DOMException('cancelled', 'AbortError'))).toBe(true);
    expect(introGaps(await served('beacio://errors'))).toEqual([]);
  });

  it('Q2: the beacio://errors INVALID_PARAMETER cause scopes a bad UUID to requestDevice() options', async () => {
    expect(tableGaps(await served('beacio://errors'))).toEqual([]);
  });

  it("Q1 and Q2 controls: pre-fix text and round 1's frame report their statements; a text that states them reports none", () => {
    // packages/mcp/src/resources/error-reference.ts:97-99 before the fix, as served (unescaped).
    const before = intro(
      'All errors are instances of `BeacioError` from `@beacio/core`.',
      'Each has a `.code` (string), an `.isRetriable` (boolean), and a `.suggestion` (human-readable fix).',
      '`Retriable: yes` means `withRetry` will re-attempt on that code; `no` means retrying is pointless.',
    );
    // Round 1's frame (rejected): it still presented the listed exceptions as all of them.
    const round1 = intro('Errors are instances of `BeacioError` from `@beacio/core`, except as follows.');
    const stated = intro(
      'Not every error from `@beacio/core` is a `BeacioError`, so check `err instanceof BeacioError` first. Raw errors include these; the list is not complete. An aborted `connect()` or `connectWithRetry()` rejects with a `DOMException` named `AbortError` (Web Bluetooth parity). A connect is aborted when `disconnect()` is called before it completes, or when the underlying `gatt.connect()` rejects with `AbortError`, which is passed through unchanged. Test for it with `isAbortError(err)`. A call such as `read()` or `write()` on a service that the `requestDevice()` options did not declare rejects with a `DOMException` named `SecurityError`, whose message names the service to add to `optionalServices`. A `read()` or `write()` on a connected device rejects with a `TypeError` when the service or characteristic is neither a UUID nor a known Bluetooth SIG name. In `requestDevice()` options, such a name rejects with `INVALID_PARAMETER`.',
      'Each `BeacioError` has a `.code` (string), an `.isRetriable` (boolean), and a `.suggestion` (human-readable fix).',
      '`Retriable: yes` means `device.connectWithRetry()` will re-attempt on that code; `no` means retrying is pointless.',
    );
    expect(introGaps(before)).toEqual([...Object.keys(ERRORS_INTRO), ...Object.keys(ALL_BEACIO_ERRORS)]);
    expect(statementGaps(introSentences(round1), NOT_EVERY_ERROR, ALL_BEACIO_ERRORS)).toEqual([
      ...Object.keys(NOT_EVERY_ERROR),
      ...Object.keys(ALL_BEACIO_ERRORS),
    ]);
    expect(introGaps(stated)).toEqual([]);
    expect(() => introSentences(ERRORS_TITLE)).toThrow(/no code table/);
    // packages/mcp/src/resources/error-reference.ts:45 before the fix, as errorTableRows() serves it.
    const rowBefore = '| INVALID_PARAMETER | Invalid argument (bad UUID, negative timeout, oversized payload) | no | x |';
    const rowStated = '| INVALID_PARAMETER | Invalid argument (bad UUID in requestDevice() options, negative timeout, oversized payload) | no | x |';
    expect(tableGaps(rowBefore)).toEqual([...Object.keys(UUID_IN_REQUEST_OPTIONS), ...Object.keys(UUID_OUTSIDE_REQUEST_OPTIONS)]);
    expect(tableGaps(rowStated)).toEqual([]);
  });
});
