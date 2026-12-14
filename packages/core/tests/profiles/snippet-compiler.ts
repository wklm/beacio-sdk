import { parseSource, checkSources, native } from '../__testsupport__/typescript.mjs';
// Compiles public SDK examples with source aliases derived from the package exports.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Node} from 'typescript/ast';
import { ScriptTarget, isCallExpression, isIdentifier, isObjectLiteralExpression } from 'typescript/ast';
import { ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import type { Diagnostic, RawCompilerOptions } from 'typescript/sync';

export interface SourceProbe {
  /** Absolute file name; the file exists only in memory. */
  name: string;
  text: string;
  /** Lines the harness added above the snippet, so reported lines point into the snippet. */
  prefixLines: number;
}

export interface TypescriptBlock {
  /** 1-based line of the opening ```typescript fence. */
  fenceLine: number;
  code: string;
}

export function typescriptBlocks(doc: string): Array<TypescriptBlock> {
  return [...doc.matchAll(/```typescript\n([\s\S]*?)```/g)].map((m) => ({
    fenceLine: doc.slice(0, m.index).split('\n').length,
    code: m[1],
  }));
}

// Snippets use a `device` they never declare; give it the real type.
const DEVICE_PRELUDE = "import type { BeacioDevice } from '@beacio/core';\ndeclare const device: BeacioDevice;\n";

export function snippetProbe(name: string, code: string): SourceProbe {
  const needsDevice = /\bdevice\b/.test(code) && !/\b(?:const|let|var)\s+device\b/.test(code);
  return {
    name,
    // `export {}` makes the probe a module, so top-level await is allowed.
    text: `${needsDevice ? DEVICE_PRELUDE : ''}${code}\nexport {};\n`,
    prefixLines: needsDevice ? 2 : 0,
  };
}

/** Must fail to compile: a characteristic without `capabilities`. */
export function controlProbe(name: string): SourceProbe {
  return {
    name,
    text: [
      "import { defineProfile } from '@beacio/core/profiles';",
      "defineProfile({ name: 'x', service: '181a', characteristics: { t: { uuid: '2a6e', parse: (dv) => dv.getUint8(0) } } });",
      'export {};',
      '',
    ].join('\n'),
    prefixLines: 0,
  };
}

export function corePaths(coreRoot: string): Record<string, Array<string>> {
  const pkg = JSON.parse(readFileSync(join(coreRoot, 'package.json'), 'utf8')) as {
    exports: Record<string, { types?: string }>;
  };
  const paths: Record<string, Array<string>> = {};
  for (const [key, entry] of Object.entries(pkg.exports)) {
    if (!entry.types) {continue;}
    const src = entry.types.replace('./dist/', 'src/').replace(/\.d\.ts$/, '.ts');
    paths[`@beacio/core${key.slice(1)}`] = [join(coreRoot, src)];
  }
  return paths;
}

export function compileProbes(coreRoot: string, probes: ReadonlyArray<SourceProbe>): ReadonlyArray<Diagnostic> {
  const options: RawCompilerOptions = {
    module: ModuleKind.ESNext,
    moduleResolution: ModuleResolutionKind.Bundler,
    target: ScriptTarget.ES2022,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
    strict: true,
    skipLibCheck: true,
    noEmit: true,
    types: ['web-bluetooth'],
    typeRoots: [join(coreRoot, 'node_modules', '@types'), join(coreRoot, '..', '..', 'node_modules', '@types')],
    paths: corePaths(coreRoot),
  };
  return checkSources(new Map(probes.map((p) => [p.name, p.text])), options);
}

export function diagnosticMessage(d: Diagnostic): string {
  return d.text;
}

/** 1-based line of a diagnostic inside its probe's snippet (0 when it has no position). */
export function snippetLine(d: Diagnostic, probe: SourceProbe): number {
  return d.startPosition ? d.startPosition.line + 1 - probe.prefixLines : 0;
}

interface DefineProfileFailure {
  /** 1-based line of the defineProfile( call inside the snippet code. */
  line: number;
  message: string;
}

export interface DefineProfileRun {
  /** How many defineProfile( calls the snippet makes. */
  calls: number;
  failures: Array<DefineProfileFailure>;
}

/**
 * Runs every `defineProfile(...)` call in `code` with `define`, the real
 * defineProfile. The argument must be an object literal: it is transpiled to
 * JavaScript and evaluated on its own, so its values cannot use a name the
 * snippet declares elsewhere (only the bodies of its functions may, since
 * defineProfile does not call parse or serialize). A call fails when its
 * argument cannot be evaluated or when defineProfile throws.
 */
export function runDefineProfileCalls(code: string, define: (config: never) => unknown): DefineProfileRun {
  const source = parseSource('snippet.ts', code);
  const run: DefineProfileRun = { calls: 0, failures: [] };
  const visit = (node: Node): void => {
    if (isCallExpression(node) && isIdentifier(node.expression) && node.expression.text === 'defineProfile') {
      run.calls += 1;
      const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      const [config] = node.arguments;
      try {
        if (!config || !isObjectLiteralExpression(config)) {throw new Error('the argument is not an object literal');}
        const js = native.transpileModule(`return (${config.getText(source)});`, {
          compilerOptions: { target: ScriptTarget.ES2022 },
        }).outputText;
        define(new Function(js)() as never);
      } catch (error) {
        run.failures.push({ line, message: error instanceof Error ? error.message : String(error) });
      }
    }
    node.forEachChild(visit);
  };
  visit(source);
  return run;
}

interface RuntimeControl {
  rule: string;
  code: string;
  /** The error defineProfile throws for this rule. */
  error: RegExp;
}

/**
 * Configs that defineProfile throws on: at least one per rule it checks at
 * runtime (a UUID it can resolve, parse() for 'read', serialize() for a write
 * capability), plus the original config, which has no capabilities and makes
 * it throw a TypeError. base.ts's types accept all but that last one today.
 * runDefineProfileCalls must report each one, with its error.
 */
const RUNTIME_CONTROLS: ReadonlyArray<RuntimeControl> = [
  {
    rule: 'service UUID that resolveUUID rejects, in double quotes',
    code: "defineProfile({ name: 'x', service: \"not-a-uuid\", characteristics: { t: { uuid: '2a6e', capabilities: ['read'], parse: (dv: DataView) => dv.getUint8(0) } } });",
    error: /^Invalid UUID: "not-a-uuid"/,
  },
  {
    rule: 'characteristic UUID that resolveUUID rejects, in a template literal',
    code: "defineProfile({ name: 'x', service: '181a', characteristics: { t: { uuid: `char-uuid`, capabilities: ['read'], parse: (dv: DataView) => dv.getUint8(0) } } });",
    error: /^Invalid UUID: "char-uuid"/,
  },
  {
    rule: "'read' without parse()",
    code: "defineProfile({ name: 'x', service: '181a', characteristics: { t: { uuid: '2a6e', capabilities: ['write', 'read'], serialize: (value: number) => new Uint8Array([value]) } } });",
    error: /missing parse\(\)/,
  },
  {
    rule: 'a write capability without serialize()',
    code: "defineProfile({ name: 'x', service: '181a', characteristics: { t: { uuid: '2a6e', capabilities: ['read', 'write'], parse: (dv: DataView) => dv.getUint8(0) } } });",
    error: /missing serialize\(\)/,
  },
  {
    rule: 'no capabilities',
    code: "defineProfile({ name: 'x', service: '181a', characteristics: { t: { uuid: '2a6e', parse: (dv: DataView) => dv.getUint8(0) } } });",
    error: /\bincludes\b/,
  },
];

/**
 * Runs RUNTIME_CONTROLS with `define`. Returns one line per control that is
 * not reported exactly once with its rule's error, so [] means the runner works.
 */
export function runtimeControlProblems(define: (config: never) => unknown): Array<string> {
  return RUNTIME_CONTROLS.flatMap(({ rule, code, error }) => {
    const run = runDefineProfileCalls(code, define);
    const messages = run.failures.map((f) => f.message);
    const ok = run.calls === 1 && messages.length === 1 && error.test(messages[0]);
    return ok ? [] : [`${rule}: ${run.calls} call(s), failures ${JSON.stringify(messages)}`];
  });
}
