// @vitest-environment node
/**
 * B2: SDK consumers read the BeacioDevice API docs as editor hover text, which comes from
 * the BUILT declarations (dist/*.d.ts): the files the npm package and the public beacio-sdk mirror
 * ship. Failure scenario: the JSDoc once moved to repo-root docs/sdk/*.md, which neither
 * ships, and device.ts kept one-line `@see docs/sdk/...` pointers, so a hover showed only that path.
 *
 * Mechanisms, each named where it runs:
 * - R1: the repo's TypeScript 7 language server (`tsc --lsp --stdio`, __testsupport__/lsp-hover.ts)
 *   hovers each public member call of BeacioDevice in a consumer-style temp project whose
 *   `@beacio/core` path maps to dist/index.d.ts. docProblems() compares each hover with its row in
 *   __testsupport__/device-doc-contract.ts (the earlier JSDoc plus this change's additions): the
 *   SHA-256 of the canonical doc text (docText(): the description and every tag's text, links
 *   reduced to their text, whitespace collapsed), and, so that a failure names the field, the
 *   summary line, @param names, @returns presence, every @throws text in order and the @example
 *   count; and no docs/sdk path anywhere. It reads TS 7 hover only; TS 5 hover is not exercised.
 * - The doc carriers (src/device-connection-api.ts, src/device-events-api.ts): lint rule
 *   beacio-device-docs/abstract-members-only flags in those two files any top-level statement but
 *   an import or an `export class` declaration, a class that is not abstract or whose `extends`
 *   is not a plain name, and any class member but a non-computed abstract method. It matches
 *   syntax only (its misses are listed in eslint/guard-rules/device-doc-carriers.mjs); negative
 *   fixtures: scripts/ci/__tests__/check-device-doc-carriers-guard.test.mjs.
 * - G1-G3: type rows checked by `tsc -p tests/tsconfig.json` (part of `npm run typecheck`); vitest
 *   does not type-check. Their negative fixtures sit in _negativeFixtures(), which never runs.
 *   G1 is tsc's abstract-member check (a non-abstract subclass of a carrier must implement every
 *   abstract member), G2 requires every public BeacioDevice method name to be a key of the
 *   carriers, G3 types the contract table by the method keys. They match key sets, not JSDoc text,
 *   and say nothing about the properties id, name, raw and connected.
 *
 * The gate builds packages before tests; a missing dist fails here loudly.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BeacioDevice } from '../src/device';
import type { BeacioDeviceEventsApi } from '../src/device-events-api';
import { CLASS_DOC, DEVICE_DOC_CONTRACT, NAME_DOC } from './__testsupport__/device-doc-contract';
import type { DeviceMethod, DocContract, DocRow, MethodKeys } from './__testsupport__/device-doc-contract';
import { hoverText, openHoverSession } from './__testsupport__/lsp-hover';
import type { HoverSession } from './__testsupport__/lsp-hover';

const CORE = resolve(__dirname, '..');
const DIST_INDEX_DTS = join(CORE, 'dist', 'index.d.ts');
const DOCS_SDK_PATH = /docs\s*\/\s*sdk/;

type HoverKind = 'method' | 'property' | 'class';

interface HoverTarget {
  /** Test name: the member, with #n for the n-th overload row. */
  readonly label: string;
  readonly key: string;
  readonly kind: HoverKind;
  readonly row: DocRow;
}

const METHOD_TARGETS: ReadonlyArray<HoverTarget> = (Object.keys(DEVICE_DOC_CONTRACT) as Array<DeviceMethod>).flatMap(
  (key) =>
    DEVICE_DOC_CONTRACT[key].map(
      (row, i, rows): HoverTarget => ({
        label: rows.length > 1 ? `${key}#${i + 1}` : key,
        key,
        kind: 'method',
        row,
      }),
    ),
);
const TARGETS: ReadonlyArray<HoverTarget> = [
  { label: 'class BeacioDevice', key: 'BeacioDevice', kind: 'class', row: CLASS_DOC },
  ...METHOD_TARGETS,
  { label: 'name', key: 'name', kind: 'property', row: NAME_DOC },
];

/** Links rendered as `[text](uri)` or left as `{@link text}` reduce to text; whitespace collapses. */
function norm(text: string): string {
  return text
    .replaceAll(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replaceAll(/\{@link\s+([^}|\s]+)(?:\s*\|\s*[^}]*)?\}/g, '$1')
    .replaceAll(/\s+/g, ' ')
    .trim();
}

interface HoverTag {
  readonly tag: string;
  /** The tag's text; for @param, the name's backticks are dropped (`name` - text). */
  readonly text: string;
}

interface ParsedHover {
  readonly signature: string;
  readonly description: string;
  readonly tags: ReadonlyArray<HoverTag>;
  readonly summary: string;
  readonly params: ReadonlyArray<string>;
  readonly returns: boolean;
  readonly throws: ReadonlyArray<string>;
  readonly examples: number;
}

/**
 * A TS 7 markdown hover: a ```typescript fence with the signature, the description, then one
 * section per tag, each starting `*@tag*` after a blank line (`*@param* \`name\` - text`,
 * `*@throws* — text`).
 */
function parseHover(hover: string): ParsedHover {
  const fence = /^```typescript\n([\s\S]*?)\n```\n?/.exec(hover);
  const body = fence ? hover.slice(fence[0].length) : hover;
  const sections = body.split(/\n\n(?=\*@\w+\*)/);
  const description = /^\s*\*@\w+\*/.test(sections[0]) ? '' : (sections.shift() ?? '');
  const tags = sections.map((s): HoverTag => {
    const m = /^\s*\*@(\w+)\*\s*(?:—\s*)?([\s\S]*)$/.exec(s);
    const tag = m ? m[1] : '';
    const text = m ? m[2] : s;
    return { tag, text: tag === 'param' ? text.replace(/^`(\w+)`/, '$1') : text };
  });
  return {
    signature: fence ? fence[1].split('\n')[0] : '',
    description,
    tags,
    summary: norm(description.trim().split('\n')[0] ?? ''),
    params: tags.filter((t) => t.tag === 'param').map((t) => /^`?(\w+)/.exec(t.text)?.[1] ?? ''),
    returns: tags.some((t) => t.tag === 'returns' || t.tag === 'return'),
    throws: tags.filter((t) => t.tag === 'throws').map((t) => norm(t.text)),
    examples: tags.filter((t) => t.tag === 'example').length,
  };
}

/** The canonical doc text: the description, then `@tag text` per tag, in order, each normalised. */
function docText(parsed: ParsedHover): Array<string> {
  return [norm(parsed.description), ...parsed.tags.map((t) => norm(`@${t.tag} ${t.text}`))];
}

const sha256 = (parts: ReadonlyArray<string>): string => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

function signaturePattern(target: HoverTarget): RegExp {
  switch (target.kind) {
    case 'method':
      return new RegExp(`^\\(method\\) BeacioDevice\\.${target.key}[<(]`);
    case 'property':
      return new RegExp(`^\\(property\\) BeacioDevice\\.${target.key}:`);
    case 'class':
      return /^(\(alias\) )?class BeacioDevice\b/;
  }
}

/** Every way the hover differs from the row; each entry starts with the field name. */
function docProblems(target: HoverTarget, hover: string | null): Array<string> {
  if (hover === null) {return ['hover: none'];}
  const got = parseHover(hover);
  const want = target.row;
  const problems: Array<string> = [];
  const show = (v: unknown): string => JSON.stringify(v);
  if (!signaturePattern(target).test(got.signature)) {problems.push(`signature: ${show(got.signature)}`);}
  if (got.summary !== want.summary) {problems.push(`summary: want ${show(want.summary)}, got ${show(got.summary)}`);}
  if (show(got.params) !== show(want.params)) {problems.push(`params: want ${show(want.params)}, got ${show(got.params)}`);}
  if (got.returns !== want.returns) {problems.push(`returns: want ${want.returns}, got ${got.returns}`);}
  if (show(got.throws) !== show(want.throws)) {problems.push(`throws: want ${show(want.throws)}, got ${show(got.throws)}`);}
  if (got.examples !== want.examples) {problems.push(`examples: want ${want.examples}, got ${got.examples}`);}
  const text = docText(got);
  const digest = sha256(text);
  if (digest !== want.textSha256) {
    problems.push(`text: sha256 want ${want.textSha256}, got ${digest} for ${show(text)}`);
  }
  if (DOCS_SDK_PATH.test(hover)) {problems.push(`pointer: the hover names docs/sdk`);}
  return problems;
}

const fieldsOf = (problems: ReadonlyArray<string>): Array<string> => problems.map((p) => p.slice(0, p.indexOf(':')));

describe('the hover harness fails closed (literal TS 7 hover text)', () => {
  // The canonical text docText() must build from `complete` below, written out by hand.
  const completeText = [
    'Write a single packet. Second line.',
    '@param service - svc.',
    '@throws {BeacioError} `WRITE_INCOMPLETE` -- partial',
    '@throws {BeacioError} `TIMEOUT` -- slow',
    '@example ```typescript await device.write(s) ```',
  ];
  const row: DocRow = {
    call: "device.write('s', 'c', new Uint8Array([1]))",
    summary: 'Write a single packet.',
    params: ['service'],
    returns: false,
    throws: ['{BeacioError} `WRITE_INCOMPLETE` -- partial', '{BeacioError} `TIMEOUT` -- slow'],
    examples: 1,
    textSha256: sha256(completeText),
  };
  const target: HoverTarget = { label: 'write', key: 'write', kind: 'method', row };
  const complete = [
    '```typescript\n(method) BeacioDevice.write(service: string): Promise<void>\n```',
    'Write a single packet.\nSecond line.\n',
    '*@param* `service` - svc.\n',
    '*@throws* — {BeacioError} `WRITE_INCOMPLETE` -- partial\n',
    '*@throws* — {BeacioError} `TIMEOUT` -- slow\n',
    '*@example*\n```typescript\nawait device.write(s)\n```\n',
  ].join('\n');

  it('accepts a hover that carries the row', () => {
    expect(docText(parseHover(complete))).toEqual(completeText);
    expect(docProblems(target, complete)).toEqual([]);
  });

  it('reports the throws list and the text when one @throws is missing', () => {
    const missing = complete.replace('\n\n*@throws* — {BeacioError} `TIMEOUT` -- slow', '');
    expect(fieldsOf(docProblems(target, missing))).toEqual(['throws', 'text']);
  });

  it('reports only the text when a description line, a @param text or an @example body changes', () => {
    for (const [from, to] of [
      ['Second line.', 'Second word.'],
      ['`service` - svc.', '`service`'],
      ['await device.write(s)', ''],
    ]) {
      expect(fieldsOf(docProblems(target, complete.replace(from, to)))).toEqual(['text']);
    }
  });

  it('reports the docs/sdk pointer hover that once shipped', () => {
    const pointer =
      '```typescript\n(method) BeacioDevice.connect(options?: ConnectOptions): Promise<void>\n```\n\n\n' +
      '*@see* — docs /sdk/device-connection-and-values.md#connect';
    const connect: HoverTarget = { ...target, label: 'connect', key: 'connect', row: DEVICE_DOC_CONTRACT.connect[0] };
    expect(fieldsOf(docProblems(connect, pointer))).toEqual(['summary', 'params', 'throws', 'examples', 'text', 'pointer']);
  });

  it('reports a missing hover and a hover for another member', () => {
    expect(docProblems(target, null)).toEqual(['hover: none']);
    const other = complete.replace('BeacioDevice.write(', 'BeacioDevice.writeAuto(');
    expect(fieldsOf(docProblems(target, other))).toEqual(['signature']);
  });

  it('reads only a null hover result as no hover; a result that is not a Hover throws', () => {
    expect(hoverText(null)).toBeNull();
    expect(hoverText({ contents: { kind: 'markdown', value: 'x' } })).toBe('x');
    expect(hoverText({ contents: ['a', { language: 'ts', value: 'b' }] })).toBe('a\nb');
    for (const result of [undefined, {}, 'x', { contents: { kind: 'markdown' } }, { contents: [null] }]) {
      expect(() => hoverText(result)).toThrow(/textDocument\/hover/);
    }
  });
});

// G1-G3 type rows: tsc -p tests/tsconfig.json (part of `npm run typecheck`) checks them; vitest
// does not type-check. G1 is tsc's own abstract-member check, which applies to every non-abstract
// class that extends the carriers (fixture N1). G2 and G3 are below.

/** Compiles only when T is never; otherwise tsc reports TS2344 naming the leftover type. */
type AssertNever<T extends never> = T;

// G2: every public method of BeacioDevice (a key whose type is a function) is a key of the
// carriers (fixture N2). Names only: R1, not G2, checks that the hover shows the carrier docs.
type _EveryMethodOnACarrier = AssertNever<Exclude<DeviceMethod, keyof BeacioDeviceEventsApi>>;

// Never called. Each @ts-expect-error row is a negative fixture: tsc must report the named code
// there, and once it stops, the directive itself is TS2578 (unused directive).
function _negativeFixtures(Carrier: typeof BeacioDeviceEventsApi, Device: typeof BeacioDevice): void {
  // N1 (G1): a non-abstract subclass that implements none of the carriers' abstract members.
  // @ts-expect-error -- missing implementations of the carriers' abstract members (TS2655: more than four)
  class _NoImplementation extends Carrier {}

  // N2 (G2): a public method that no carrier declares.
  class _ExtraMethod extends Device {
    extra(): void {}
  }
  // @ts-expect-error -- 'extra' is left over, so the type does not satisfy never (TS2344)
  type _Leftover = AssertNever<Exclude<MethodKeys<_ExtraMethod>, keyof BeacioDeviceEventsApi>>;

  // N3 (G3): a contract table without one method's rows.
  const { connect: _connect, ...withoutConnect } = DEVICE_DOC_CONTRACT;
  // @ts-expect-error -- property 'connect' is missing (TS2741)
  const _missing: DocContract = withoutConnect;
}

describe('R1 shipped .d.ts hover (tsc --lsp over dist/index.d.ts)', () => {
  const hovers = new Map<string, string | null>();
  let project = '';

  beforeAll(async () => {
    if (!existsSync(DIST_INDEX_DTS)) {
      throw new Error(`Missing build output ${DIST_INDEX_DTS} — run \`npm run build -w packages/core\` first.`);
    }
    project = mkdtempSync(join(tmpdir(), 'beacio-dts-docs-'));
    const typeRoots = dirname(dirname(require.resolve('@types/web-bluetooth/package.json')));
    const tsconfig = {
      compilerOptions: {
        strict: true,
        target: 'es2022',
        module: 'esnext',
        moduleResolution: 'bundler',
        lib: ['es2022', 'dom'],
        noEmit: true,
        skipLibCheck: true,
        types: ['web-bluetooth'],
        typeRoots: [typeRoots],
        paths: { '@beacio/core': [DIST_INDEX_DTS] },
      },
      files: ['consumer.ts'],
    };
    writeFileSync(join(project, 'tsconfig.json'), JSON.stringify(tsconfig, null, 2));

    // Line 0 imports the type, line 1 is the class row, then one line per target.
    const lines = ["import type { BeacioDevice } from '@beacio/core';", `${CLASS_DOC.call};`];
    const positions = new Map<string, { line: number; character: number }>();
    positions.set('class BeacioDevice', { line: 1, character: CLASS_DOC.call.lastIndexOf('BeacioDevice') });
    for (const target of TARGETS) {
      if (target.kind === 'class') {continue;}
      positions.set(target.label, { line: lines.length, character: 'device.'.length });
      lines.push(`${target.row.call};`);
    }
    lines.push('export {};', '');
    const text = lines.join('\n');
    const consumer = join(project, 'consumer.ts');
    writeFileSync(consumer, text);

    const session: HoverSession = await openHoverSession(project, consumer, text);
    try {
      for (const target of TARGETS) {
        hovers.set(target.label, await session.hover(positions.get(target.label) as { line: number; character: number }));
      }
    } finally {
      await session.close();
    }
  }, 60_000);

  afterAll(() => {
    if (project) {rmSync(project, { recursive: true, force: true });}
  });

  it('every row call names its member', () => {
    const misnamed = TARGETS.filter((t) => t.kind !== 'class' && !new RegExp(`^device\\.${t.key}\\b`).test(t.row.call));
    expect(misnamed.map((t) => t.label)).toEqual([]);
  });

  it('no hover names docs/sdk', () => {
    expect([...hovers].filter(([, hover]) => DOCS_SDK_PATH.test(hover ?? '')).map(([label]) => label)).toEqual([]);
  });

  it.each(TARGETS.map((t) => [t.label, t] as const))('%s', (_label, target) => {
    expect(docProblems(target, hovers.get(target.label) ?? null)).toEqual([]);
  });
});
