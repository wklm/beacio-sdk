import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Diagnostic } from 'typescript/sync';
import { resourceTexts, schemaProfileDeclarations, sketchConfig, sketchEntry, sketchMethods } from './support/profile-resource-text';
import { defineProfile } from '../../core/src/profiles/base';
import { compileProbes, controlProbe, corePaths, diagnosticMessage, runDefineProfileCalls, runtimeControlProblems, snippetLine, snippetProbe, typescriptBlocks } from '../../core/tests/profiles/snippet-compiler';
import type { SourceProbe } from '../../core/tests/profiles/snippet-compiler';

// Doc-snippet guard for the profile docs in src/resources/index.ts.
//
// These resources teach coding agents how to write a @beacio/core profile,
// so their code has to match the real API:
//   - every ```typescript block with an import is type-checked as code, and
//     the beacio://docs/api sketch is the only defineProfile block without one;
//   - the config type in the beacio://docs/api defineProfile sketch has the
//     keys of the real ProfileConfig (base.ts) and is assignable to it, and its
//     characteristic type is assignable to the real CharacteristicDefinition;
//     every characteristic config it accepts, over all capability tuples, also
//     compiles against base.ts and builds with the real defineProfile at
//     runtime; it can express each capability set readChar / subscribeChar /
//     writeChar need; its `p.<method>(...)` lines have the real parameter and
//     return types, and the first of them is connect();
//   - the beacio://schema defineProfile line, compiled with the declarations
//     the schema gives right above it, the schema's BaseProfile, and only
//     BeacioDevice from @beacio/core, matches the real defineProfile: same
//     parameters, the real function assignable to the schema's, and for a
//     sample config the same statics, constructor parameters and public
//     instance members;
//   - the serialize() examples in the sketch and schema comments annotate
//     their parameter, so writeChar accepts a value;
//   - the real defineProfile builds the config of every defineProfile call in
//     an import snippet, so what only its runtime checks catch (UUIDs, parse()
//     for 'read', serialize() for a write capability) is covered too.
//
// The resource text is read from the resource modules' syntax trees, not by
// importing registerResources, so the test needs no @beacio/core build. The
// compile harness is shared with core's consumer examples (snippet-compiler.ts).

const PKG_ROOT = join(import.meta.dirname, '..');
const CORE = join(PKG_ROOT, '..', 'core');
const BASE = JSON.stringify(join(CORE, 'src', 'profiles', 'base'));

interface Probe extends SourceProbe {
  label: string;
}

const RESOURCES = resourceTexts(join(PKG_ROOT, 'src', 'resources', 'index.ts'));

const CODE_PROBES: Array<Probe> = [];
for (const [uri, text] of RESOURCES) {
  typescriptBlocks(text).forEach(({ code }, n) => {
    if (!/^import /m.test(code)) {return;}
    CODE_PROBES.push({
      ...snippetProbe(join(PKG_ROOT, 'test', `__resource_probe_${CODE_PROBES.length}.ts`), code),
      label: `${uri} block ${n + 1}`,
    });
  });
}

// The beacio://docs/api defineProfile sketch: the first block there that calls defineProfile(.
const SKETCH_BLOCK = typescriptBlocks(RESOURCES.get('beacio://docs/api') ?? '')
  .map((b) => b.code)
  .find((code) => code.includes('defineProfile(')) ?? '';

// defineProfile blocks that have no import, so CODE_PROBES does not compile
// them. Only the sketch may be one; it is checked by the type probes below.
const UNCHECKED = [...RESOURCES].flatMap(([uri, text]) =>
  typescriptBlocks(text)
    .filter(({ code }) => code.includes('defineProfile(') && !/^import /m.test(code))
    .map(({ code }) => ({ uri, code })),
);

const EQUAL = 'type Equal<A, B> = (<X>() => X extends A ? 1 : 2) extends (<X>() => X extends B ? 1 : 2) ? true : false;';

const ENTRY = sketchEntry(SKETCH_BLOCK);
const CONFIG = sketchConfig(SKETCH_BLOCK);
const SKETCH: Probe = {
  name: join(PKG_ROOT, 'test', '__resource_sketch.ts'),
  text: [
    `import type { CharacteristicDefinition, ProfileConfig } from ${BASE};`,
    EQUAL,
    `type Documented<T, W> = ${ENTRY};`,
    'declare const documented: Documented<number, string>;',
    'export const real: CharacteristicDefinition<number, string> = documented;',
    `type DocumentedConfig<T, W> = ${CONFIG};`,
    'type RealConfig = ProfileConfig<Record<string, CharacteristicDefinition<number, string>>>;',
    'declare const documentedConfig: DocumentedConfig<number, string>;',
    'export const realConfig: RealConfig = documentedConfig;',
    'export const configKeys: Equal<keyof DocumentedConfig<number, string>, keyof RealConfig> = true;',
    '',
  ].join('\n'),
  label: 'beacio://docs/api defineProfile sketch',
  prefixLines: 0,
};

// Each sketch method line against the real method of a profile with one
// characteristic `k` that reads T, writes W and notifies. The real methods are
// generic; Shape instantiates them at their constraint, which here is 'k'.
const SKETCH_METHODS = sketchMethods(SKETCH_BLOCK);
const METHOD_HEADER = [
  "import type { WriteOptions } from '@beacio/core';",
  "import { defineProfile } from '@beacio/core/profiles';",
  EQUAL,
  'type T = { readonly sketchRead: true };',
  'type W = { readonly sketchWrite: true };',
  "type K = 'k';",
  "type Instance = InstanceType<ReturnType<typeof defineProfile<{ k: { uuid: string; capabilities: readonly ['read', 'write', 'notify']; parse: (dv: DataView) => T; serialize: (value: W) => BufferSource } }>>>;",
  'type Shape<F> = F extends (...args: infer A) => infer R ? [A, R] : never;',
];
const METHODS: Probe = {
  name: join(PKG_ROOT, 'test', '__resource_sketch_methods.ts'),
  text: [
    ...METHOD_HEADER,
    ...SKETCH_METHODS.map(({ name, type }) => `export const ${name}: Equal<Shape<${type}>, Shape<Instance['${name}']>> = true;`),
    '',
  ].join('\n'),
  label: 'beacio://docs/api sketch methods',
  prefixLines: METHOD_HEADER.length,
};

// Every ordered tuple of distinct capabilities, each with parse(), serialize()
// or both. A config is valid when it compiles against base.ts AND the real
// defineProfile builds it: base.ts alone accepts some configs that throw, such
// as ['read', 'write'] without serialize().
type Capability = 'read' | 'write' | 'writeWithoutResponse' | 'notify';
const CAPABILITIES: Array<Capability> = ['read', 'write', 'writeWithoutResponse', 'notify'];
const FUNCTIONS = [['parse'], ['serialize'], ['parse', 'serialize']] as const;

interface Case {
  capabilities: Array<Capability>;
  functions: ReadonlyArray<string>;
  sketchLine: number;
  realLine: number;
}

function capabilityTuples(prefix: Array<Capability> = []): Array<Array<Capability>> {
  return CAPABILITIES.filter((c) => !prefix.includes(c)).flatMap((c) => {
    const tuple = [...prefix, c];
    return [tuple, ...capabilityTuples(tuple)];
  });
}

const CASE_HEADER = [
  `import type { CharacteristicDefinition } from ${BASE};`,
  `type Documented<T, W> = ${ENTRY};`,
  'const parse = (dv: DataView): number => dv.getUint8(0);',
  'const serialize = (value: number): BufferSource => new Uint8Array([value]);',
];
const CASES: Array<Case> = capabilityTuples().flatMap((capabilities) =>
  FUNCTIONS.map((functions) => ({ capabilities, functions, sketchLine: 0, realLine: 0 })),
);
// The header spans several lines (the sketch type is multi-line); each case line is one line.
const caseLines: Array<string> = CASE_HEADER.join('\n').split('\n');
CASES.forEach((c, n) => {
  const literal = `{ uuid: '2a6e', capabilities: ${JSON.stringify(c.capabilities)}, ${c.functions.join(', ')} }`;
  caseLines.push(`export const sketch${n}: Documented<number, number> = ${literal};`);
  c.sketchLine = caseLines.length;
  caseLines.push(`export const real${n}: CharacteristicDefinition<number, number> = ${literal};`);
  c.realLine = caseLines.length;
});
const CASE_PROBE: Probe = {
  name: join(PKG_ROOT, 'test', '__resource_sketch_cases.ts'),
  text: `${caseLines.join('\n')}\n`,
  label: 'beacio://docs/api sketch cases',
  prefixLines: 0,
};

function buildsAtRuntime(c: Case): boolean {
  const config: Record<string, unknown> = { uuid: '2a6e', capabilities: c.capabilities };
  if (c.functions.includes('parse')) {config.parse = (dv: DataView) => dv.getUint8(0);}
  if (c.functions.includes('serialize')) {config.serialize = (value: number) => new Uint8Array([value]);}
  try {
    defineProfile({ name: 'x', service: '181a', characteristics: { c: config as never } });
    return true;
  } catch {
    return false;
  }
}

// The schema's defineProfile line, the declarations right above it (up to the
// previous blank line), and the schema's BaseProfile class, which is part of
// the profile type defineProfile returns. Only BeacioDevice comes from the
// public @beacio/core entry point: the schema's BeacioDevice lists only some of
// the class's members.
const { signatures: SIGNATURES, declarations: DECLARATIONS, baseProfile: BASE_PROFILE } = schemaProfileDeclarations(RESOURCES.get('beacio://schema') ?? '');
const SIGNATURE_HEADER = [
  "import type { BeacioDevice } from '@beacio/core';",
  "import { defineProfile as real } from '@beacio/core/profiles';",
];
// Two separately declared types that use `infer` are never identical to the
// compiler, and the real BaseProfile has private members that no declaration
// can match. So the generic function is compared by its parameters and by
// assignability of the real function to the schema's, and the profile it
// returns is compared on a sample config with every kind of characteristic:
// the statics and constructor parameters exactly, and every public instance
// member by its parameter and return types (generic methods at their
// constraints).
const SIGNATURE_CHECKS = [
  EQUAL,
  'export const parameters: Equal<Parameters<typeof defineProfile>, Parameters<typeof real>> = true;',
  'export const assignable: [typeof real] extends [typeof defineProfile] ? true : false = true;',
  'type Sample = {',
  "  r: { uuid: string; capabilities: readonly ['read']; parse: (dv: DataView) => number };",
  "  rn: { uuid: string; capabilities: readonly ['read', 'notify']; parse: (dv: DataView) => boolean };",
  "  w: { uuid: string; capabilities: readonly ['write']; serialize: (value: string) => BufferSource };",
  "  ww: { uuid: string; capabilities: readonly ['writeWithoutResponse', 'notify']; serialize: (value: bigint) => BufferSource };",
  "  rwn: { uuid: string; capabilities: readonly ['write', 'read', 'notify']; parse: (dv: DataView) => Date; serialize: (value: Date) => BufferSource };",
  '};',
  'type Ours = ReturnType<typeof defineProfile<Sample>>;',
  'type Theirs = ReturnType<typeof real<Sample>>;',
  'type Members<I> = { [M in keyof I]: I[M] extends (...args: infer A) => infer R ? [A, R] : I[M] };',
  'export const statics: Equal<Pick<Ours, keyof Ours>, Pick<Theirs, keyof Theirs>> = true;',
  'export const constructs: Equal<ConstructorParameters<Ours>, ConstructorParameters<Theirs>> = true;',
  'export const members: Equal<Members<InstanceType<Ours>>, Members<InstanceType<Theirs>>> = true;',
];
const SIGNATURE: Probe = {
  name: join(PKG_ROOT, 'test', '__resource_signature.ts'),
  text: [
    ...SIGNATURE_HEADER,
    ...BASE_PROFILE,
    ...DECLARATIONS,
    (SIGNATURES[0] ?? '').replace(/^export function /, 'declare function '),
    ...SIGNATURE_CHECKS,
    '',
  ].join('\n'),
  // Reported lines count from the BaseProfile declaration.
  label: 'beacio://schema defineProfile signature',
  prefixLines: SIGNATURE_HEADER.length,
};

// The `serialize: (...) => ...` examples written in backticks in the sketch and
// schema comments. Each must leave writeChar a value type: an unannotated
// parameter is inferred as never, and writeChar then accepts nothing.
const SERIALIZE_DOCS = ['beacio://docs/api', 'beacio://schema'];
const SERIALIZE_EXAMPLES = SERIALIZE_DOCS.flatMap((uri) =>
  [...(RESOURCES.get(uri) ?? '').matchAll(/`(serialize: [^`]*)`/g)].map((m) => ({ uri, example: m[1] })),
);
const SERIALIZE_HEADER = ["import { defineProfile } from '@beacio/core/profiles';"];
const SERIALIZE: Probe = {
  name: join(PKG_ROOT, 'test', '__resource_serialize.ts'),
  text: [
    ...SERIALIZE_HEADER,
    ...SERIALIZE_EXAMPLES.flatMap(({ example }, n) => [
      `const P${n} = defineProfile({ name: 'x', service: '181a', characteristics: { c: { uuid: '2a6e', capabilities: ['write'], ${example} } } });`,
      `export const accepts${n}: [Parameters<InstanceType<typeof P${n}>['writeChar']>[1]] extends [never] ? false : true = true;`,
    ]),
    '',
  ].join('\n'),
  label: 'serialize() examples',
  prefixLines: SERIALIZE_HEADER.length,
};

const CONTROL: Probe = { ...controlProbe(join(PKG_ROOT, 'test', '__resource_control.ts')), label: 'control' };

const PATHS = corePaths(CORE);

describe('src/resources/index.ts profile docs match @beacio/core', () => {
  const all = [...CODE_PROBES, SKETCH, CASE_PROBE, METHODS, SIGNATURE, SERIALIZE, CONTROL];
  let diagnostics: ReadonlyArray<Diagnostic> = [];

  beforeAll(() => {
    diagnostics = compileProbes(CORE, all);
  }, 30_000);

  // "<label>:<line> — <message>", with <line> counted inside the snippet.
  function errorsIn(probes: Array<Probe>): Array<string> {
    const byName = new Map(probes.map((p) => [p.name, p]));
    const errors: Array<string> = [];
    for (const d of diagnostics) {
      const probe = d.fileName ? byName.get(d.fileName) : undefined;
      if (probe) {errors.push(`${probe.label}:${snippetLine(d, probe)} — ${diagnosticMessage(d)}`);}
    }
    return errors;
  }

  function caseErrorLines(): Set<number> {
    return new Set(
      diagnostics.filter((d) => d.fileName === CASE_PROBE.name).map((d) => snippetLine(d, CASE_PROBE)),
    );
  }

  it('sanity: finds the resources, snippets, sketch and signature to check', () => {
    for (const uri of ['beacio://docs/api', 'beacio://profiles', 'beacio://schema']) {
      expect(RESOURCES.has(uri)).toBe(true);
    }
    expect(
      CODE_PROBES.some((p) => p.label.startsWith('beacio://profiles ') && p.text.includes('defineProfile(')),
    ).toBe(true);
    expect(UNCHECKED).toEqual([{ uri: 'beacio://docs/api', code: SKETCH_BLOCK }]);
    expect(ENTRY).toMatch(/\buuid\b/);
    expect(CONFIG).toContain('[key: string]:');
    expect(CASES).toHaveLength(64 * FUNCTIONS.length);
    // The runtime oracle can tell a config that builds from one that throws.
    const readOnly = (functions: string): Case | undefined =>
      CASES.find((c) => c.capabilities.join() === 'read' && c.functions.join() === functions);
    expect(buildsAtRuntime(readOnly('parse')!)).toBe(true);
    expect(buildsAtRuntime(readOnly('serialize')!)).toBe(false);
    expect(SIGNATURES).toHaveLength(1);
    expect(DECLARATIONS.length).toBeGreaterThan(0);
    expect(BASE_PROFILE.length).toBeGreaterThan(0);
    expect(PATHS['@beacio/core']).toBeDefined();
    expect(PATHS['@beacio/core/profiles']).toBeDefined();
    expect(Object.values(PATHS).flat().filter((p) => !existsSync(p))).toEqual([]);
  });

  it('every import snippet type-checks', () => {
    expect(errorsIn(CODE_PROBES)).toEqual([]);
  });

  it('the beacio://docs/api sketch config and characteristic types match the real ones', () => {
    expect(errorsIn([SKETCH])).toEqual([]);
  });

  it('every characteristic config the sketch accepts compiles against base.ts and builds', () => {
    const errorLines = caseErrorLines();
    const broken = CASES.filter((c) => !errorLines.has(c.sketchLine))
      .filter((c) => errorLines.has(c.realLine) || !buildsAtRuntime(c))
      .map((c) => `${JSON.stringify(c.capabilities)} with ${c.functions.join(' + ')}`);
    expect(broken).toEqual([]);
  });

  it('the sketch can express what readChar, subscribeChar and writeChar need', () => {
    const errorLines = caseErrorLines();
    const needed: Array<Array<Capability>> = [
      ['read'],
      ['read', 'notify'],
      ['write'],
      ['writeWithoutResponse'],
      ['read', 'write'],
      ['read', 'writeWithoutResponse'],
      ['read', 'write', 'notify'],
      ['read', 'writeWithoutResponse', 'notify'],
    ];
    const missing = needed
      .filter((capabilities) => {
        const functions = [
          ...(capabilities.includes('read') ? ['parse'] : []),
          ...(capabilities.some((c) => c !== 'read' && c !== 'notify') ? ['serialize'] : []),
        ];
        const match = CASES.find(
          (c) => c.capabilities.join() === capabilities.join() && c.functions.join() === functions.join(),
        );
        return !match || errorLines.has(match.sketchLine);
      })
      .map((capabilities) => JSON.stringify(capabilities));
    expect(missing).toEqual([]);
  });

  it('the sketch method lines have the real parameter and return types', () => {
    const names = SKETCH_METHODS.map((m) => m.name);
    expect(names).toEqual(expect.arrayContaining(['connect', 'readChar', 'subscribeChar', 'writeChar']));
    // readChar and writeChar reject with DEVICE_DISCONNECTED until connect();
    // subscribeChar does not throw, but notifies only once the device connects.
    expect(names[0]).toBe('connect');
    const errors = diagnostics
      .filter((d) => d.fileName === METHODS.name)
      .map((d) => {
        const method = SKETCH_METHODS[snippetLine(d, METHODS) - 1];
        return `${method ? `p.${method.name}: ${method.type}` : `line ${snippetLine(d, METHODS)}`} — ${diagnosticMessage(d)}`;
      });
    expect(errors).toEqual([]);
  });

  it('the beacio://schema defineProfile line and its declarations match the real defineProfile', () => {
    expect(errorsIn([SIGNATURE])).toEqual([]);
  });

  it('the serialize() examples annotate the value, so writeChar accepts it', () => {
    expect(SERIALIZE_DOCS.filter((uri) => !SERIALIZE_EXAMPLES.some((e) => e.uri === uri))).toEqual([]);
    const errors = diagnostics
      .filter((d) => d.fileName === SERIALIZE.name)
      .map((d) => {
        const example = SERIALIZE_EXAMPLES[Math.floor((snippetLine(d, SERIALIZE) - 1) / 2)];
        return `${example ? `${example.uri}: ${example.example}` : `line ${snippetLine(d, SERIALIZE)}`} — ${diagnosticMessage(d)}`;
      });
    expect(errors).toEqual([]);
  });

  it('the real defineProfile builds every defineProfile config in the import snippets', () => {
    // The runner reports each control config, with that rule's error.
    expect(runtimeControlProblems(defineProfile)).toEqual([]);
    const failures: Array<string> = [];
    for (const probe of CODE_PROBES.filter((p) => p.text.includes('defineProfile('))) {
      const run = runDefineProfileCalls(probe.text, defineProfile);
      if (run.calls === 0) {failures.push(`${probe.label} — no defineProfile( call found`);}
      for (const f of run.failures) {failures.push(`${probe.label}:${f.line - probe.prefixLines} — ${f.message}`);}
    }
    expect(failures).toEqual([]);
  });

  it('harness self-check: the control probe fails and nothing outside the probes reports', () => {
    expect(errorsIn([CONTROL]).length).toBeGreaterThan(0);
    const names = new Set(all.map((p) => p.name));
    const outside = diagnostics
      .filter((d) => !d.fileName || !names.has(d.fileName))
      .map((d) => `${d.fileName ?? '(global)'} — ${diagnosticMessage(d)}`);
    expect(outside).toEqual([]);
  });
});
