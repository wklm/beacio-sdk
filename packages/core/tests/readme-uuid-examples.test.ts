/**
 * Doc-example guard: every GATT call in the documentation
 * that ships with @beacio/core must name a service and a characteristic that
 * `resolveUUID` actually resolves. Two surfaces are checked:
 *
 * - `README.md` (in the npm tarball and the SDK mirror), and
 * - the JSDoc comments of `src/**` (emitted into the `.d.ts` files, so they
 *   are what IntelliSense shows on hover).
 *
 * The README write/writeAuto/writeFragmented examples used 'uart_service' and
 * 'tx_characteristic'. Neither is a Bluetooth SIG registry name (Nordic UART
 * is a vendor 128-bit UUID), so a copied example threw a TypeError before it
 * reached the device. The type checker cannot catch this: both parameters are
 * plain `string`. So this harness finds every
 * `device.<gattMethod>(service, characteristic, …)` call, resolves each
 * argument (a string literal, or an identifier bound by a `const X = '…'` in
 * the same document), and asserts it resolves — and that a registry NAME in
 * the service slot is a service and one in the characteristic slot is a
 * characteristic.
 *
 * It fails closed: the whole document is scanned (not only fenced blocks of
 * one language), every `device.<gattMethod>(` call site with arguments must be
 * parsed, and the list of GATT methods is checked against BeacioDevice's own
 * signatures so a new (service, characteristic) method cannot be missed.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { resolveUUID, getServiceName, getCharacteristicName } from '../src/uuid';
import { NUS_SERVICES } from '../src/profiles/nordic-uart';

const PKG = resolve(__dirname, '..');
const README = join(PKG, 'README.md');
const SRC = join(PKG, 'src');
const DEVICE = join(SRC, 'device.ts');
const NUS_PROFILE = join(SRC, 'profiles', 'nordic-uart.ts');

/** BeacioDevice methods whose first two parameters are (service, characteristic). */
const GATT_METHODS = [
  'read',
  'write',
  'writeWithoutResponse',
  'writeAuto',
  'writeLarge',
  'writeFragmented',
  'subscribe',
  'subscribeAsync',
  'notifications',
  'onCharacteristicOverflow',
];
const METHODS = GATT_METHODS.join('|');

const FULL_OR_HEX_RE = /^(?:[0-9a-f]{4}|[0-9a-f]{8}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/**
 * A `device.<method>(` call site that takes arguments. Prose mentions such as
 * `device.read()` and elided placeholders such as `device.subscribe(...)` are
 * not runnable examples, so they are not call sites.
 */
const CALL_SITE_RE = new RegExp(String.raw`\bdevice\.(?:${METHODS})\((?!\s*\)|\s*\.\.\.\s*\))`, 'g');

/**
 * One call argument: a quoted literal or an identifier, captured as the named
 * group `<name>`. The closing quote is a named backreference, so the pattern
 * does not depend on how many groups come before it.
 */
const arg = (name: string): string =>
  String.raw`\s*(?<${name}>(?<${name}Q>['"])[^'"\n]*\k<${name}Q>|[A-Za-z_$][\w$]*)\s*`;
/** A parsed call: `device.<method>(service, characteristic` followed by `,` or `)`. */
const CALL_RE = new RegExp(String.raw`\bdevice\.(?<method>${METHODS})\(${arg('service')},${arg('characteristic')}[,)]`, 'g');

/** One parsed `device.<method>(service, characteristic, …)` call and where it is. */
interface GattCall {
  method: string;
  service: string;
  characteristic: string;
  where: string;
}

/** A documentation text and the file line its first character sits on. */
interface DocText {
  file: string;
  text: string;
  line: number;
}

/** Every `const X = '…'` binding in the texts. A name bound to two values is ambiguous. */
function constBindings(texts: Array<DocText>): Map<string, Set<string>> {
  const consts = new Map<string, Set<string>>();
  for (const { text } of texts) {
    for (const m of text.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*(['"])([^'"\n]*)\2/g)) {
      if (!consts.has(m[1])) {consts.set(m[1], new Set());}
      consts.get(m[1])!.add(m[3]);
    }
  }
  return consts;
}

/** Parse every GATT call, and count the raw call sites to prove none was skipped. */
function extract(texts: Array<DocText>): { calls: Array<GattCall>; callSites: number } {
  const calls: Array<GattCall> = [];
  let callSites = 0;
  for (const { file, text, line } of texts) {
    callSites += [...text.matchAll(CALL_SITE_RE)].length;
    for (const m of text.matchAll(CALL_RE)) {
      const { method, service, characteristic } = m.groups!;
      calls.push({
        method,
        service,
        characteristic,
        where: `${file}:${line + text.slice(0, m.index).split('\n').length - 1}`,
      });
    }
  }
  return { calls, callSites };
}

/** The README as one document. */
function readmeTexts(): Array<DocText> {
  return [{ file: 'README.md', text: readFileSync(README, 'utf8'), line: 1 }];
}

/** Every `.ts` file under `dir`, recursively. */
function tsFiles(dir: string): Array<string> {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) {return tsFiles(p);}
    return e.isFile() && p.endsWith('.ts') ? [p] : [];
  });
}

/**
 * Every block comment in `src/**`, with its ` * ` gutters stripped, as its own
 * document (a `const` in one comment does not bind an identifier in another).
 */
function jsdocTexts(): Array<DocText> {
  return tsFiles(SRC).flatMap((file) => {
    const source = readFileSync(file, 'utf8');
    return [...source.matchAll(/\/\*[\s\S]*?\*\//g)].map((m) => ({
      file: relative(PKG, file),
      text: m[0].replaceAll(/^[ \t]*\/?\*+\/?[ \t]?/gm, ''),
      line: source.slice(0, m.index).split('\n').length,
    }));
  });
}

/** Resolve a call argument to its string value: a literal, or an unambiguous `const`. */
function argValue(token: string, consts: Map<string, Set<string>>): string | undefined {
  if (/^['"]/.test(token)) {return token.slice(1, -1);}
  const values = consts.get(token);
  return values?.size === 1 ? [...values][0] : undefined;
}

/** Why `token` in `slot` does not resolve, or undefined when it does. */
function problem(token: string, slot: 'service' | 'characteristic', consts: Map<string, Set<string>>): string | undefined {
  const value = argValue(token, consts);
  if (value === undefined) {
    const n = consts.get(token)?.size ?? 0;
    return n > 1
      ? `${token} is bound to ${n} different values in this document`
      : `${token} is not a string literal or a const bound in this document`;
  }
  let uuid: string;
  try {
    // Resolve as BeacioDevice does: with the slot as the kind preference, so a
    // name in both tables (current_time) is checked against the right one.
    uuid = resolveUUID(value, slot);
  } catch (error) {
    return `'${value}' does not resolve: ${(error as Error).message}`;
  }
  if (FULL_OR_HEX_RE.test(value)) {return undefined;}
  const name = slot === 'service' ? getServiceName(uuid) : getCharacteristicName(uuid);
  return name === undefined ? `'${value}' resolves, but not to a ${slot}` : undefined;
}

/** Every unresolvable argument across the documents, one message each. */
function offenders(docs: Array<DocText>): Array<string> {
  return docs.flatMap((doc) => {
    const consts = constBindings([doc]);
    return extract([doc]).calls.flatMap((c) =>
      (
        [
          ['service', c.service],
          ['characteristic', c.characteristic],
        ] as const
      ).flatMap(([slot, token]) => {
        const why = problem(token, slot, consts);
        return why ? [`${c.where} device.${c.method}() ${slot}: ${why}`] : [];
      }),
    );
  });
}

describe('GATT method list', () => {
  it('matches every BeacioDevice method whose first two parameters are (service, characteristic)', () => {
    const device = readFileSync(DEVICE, 'utf8');
    const sig = /^\s{2}(?:async\s+)?([A-Za-z]\w*)(?:<[^>(]*>)?\(\s*service:\s*string,\s*characteristic:\s*string\b/gm;
    const declared = new Set([...device.matchAll(sig)].map((m) => m[1]));
    expect([...declared].sort()).toEqual([...GATT_METHODS].sort());
  });
});

describe('the harness fails closed', () => {
  const doc = (text: string): DocText => ({ file: 'fixture.md', text, line: 1 });

  it('checks calls in fences of any language and outside fences', () => {
    const md = "```\ndevice.write('uart_service', 'battery_level', v)\n```\n\nInline: `device.read('heart_rate', 'tx_characteristic')`.\n";
    expect(offenders([doc(md)])).toHaveLength(2);
  });

  it('counts a call it cannot parse, so the counts disagree', () => {
    const { calls, callSites } = extract([doc('await device.write(`uart_service`, SVC_CHAR, v)\n')]);
    expect([calls.length, callSites]).toEqual([0, 1]);
  });

  it('rejects an identifier bound to two different values', () => {
    const md = "const SVC = 'heart_rate';\nconst SVC = 'battery_service';\ndevice.read(SVC, 'battery_level')\n";
    expect(offenders([doc(md)])).toEqual([expect.stringContaining('bound to 2 different values')]);
  });

  it('resolves each slot with its kind, as BeacioDevice does', () => {
    expect(offenders([doc("device.read('current_time', 'current_time')\n")])).toEqual([]);
    expect(offenders([doc("device.read('battery_level', 'battery_service')\n")])).toHaveLength(2);
  });

  it('ignores prose mentions and elided placeholders', () => {
    expect(extract([doc('Use `device.read()` or `device.subscribe(...)`.')]).callSites).toBe(0);
  });
});

describe('packages/core/README.md GATT examples', () => {
  const docs = readmeTexts();
  const consts = constBindings(docs);
  const { calls, callSites } = extract(docs);

  it('parses every device.<gatt method>( call site, so no argument form is skipped', () => {
    expect(calls.length).toBe(callSites);
  });

  it('finds the GATT calls, including the write examples (fails closed if extraction breaks)', () => {
    expect(calls.length).toBeGreaterThanOrEqual(10);
    const methods = new Set(calls.map((c) => c.method));
    for (const m of ['read', 'write', 'writeAuto', 'writeFragmented', 'subscribe']) {
      expect(methods).toContain(m);
    }
  });

  it('the NUS write examples target the exact service and RX UUIDs of NordicUARTProfile', () => {
    // RX is not exported from the profile, so read its source of truth.
    const rx = /const NUS_RX = '([0-9a-f-]+)'/.exec(readFileSync(NUS_PROFILE, 'utf8'))?.[1];
    expect(rx).toBeDefined();
    const nusCalls = calls.filter((c) => ['writeAuto', 'writeFragmented'].includes(c.method) || c.service === 'NUS_SERVICE');
    // write, writeAuto and writeFragmented (the doc-example guard's three examples), and writeWithoutResponse in the
    // writeInWindows example's target (K3).
    expect(new Set(nusCalls.map((c) => c.method))).toEqual(
      new Set(['write', 'writeAuto', 'writeFragmented', 'writeWithoutResponse']),
    );
    for (const c of nusCalls) {
      expect([c.where, argValue(c.service, consts)]).toEqual([c.where, NUS_SERVICES[0]]);
      expect([c.where, argValue(c.characteristic, consts)]).toEqual([c.where, rx]);
    }
  });

  it('every (service, characteristic) argument resolves to the right kind of UUID', () => {
    expect(offenders(docs)).toEqual([]);
  });
});

describe('packages/core/src JSDoc GATT examples', () => {
  const docs = jsdocTexts();
  const { calls, callSites } = extract(docs);

  it('parses every device.<gatt method>( call site with arguments', () => {
    expect(calls.length).toBe(callSites);
    expect(calls.length).toBeGreaterThanOrEqual(10);
  });

  it('every (service, characteristic) argument resolves to the right kind of UUID', () => {
    expect(offenders(docs)).toEqual([]);
  });
});
