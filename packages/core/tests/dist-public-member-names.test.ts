// @vitest-environment node
/**
 * The property names the npm ESM/CJS build renames, checked against the declared surface.
 *
 * tsdown.config.ts minifies every npm ESM/CJS chunk with esbuild `mangleProps`. esbuild renames a
 * matching name where it is an unquoted property name (class member, member access, object or
 * destructuring key). A quoted key or string is left, as mangleQuoted is unset, unless it carries
 * esbuild's @__KEY__ comment mark; B(ii)'s quoted probe reads rely on that. esbuild matches names
 * and does not read TypeScript visibility. Before the mangle audit the suffix `DisconnectReason$`, meant for a
 * private field, also renamed the public BeacioDevice.getLastDisconnectReason() in
 * dist/index.{mjs,js}. The other SDK tests import src/, so none saw it. The arms, and what each matches:
 *   S     `npm run typecheck` (core's tsc -p tests/tsconfig.json): a MANGLED_INTERNAL_PROPS entry among
 *         the string keys `keyof` gives for a value one of the 12 entry modules exports (for a class,
 *         its static side and, when its constructor is public, its instance side; index-signature
 *         keys dropped), or a list typed wider than string literals. Known miss: protected members,
 *         type-only exports, members nested in option types, the instance side of a class whose
 *         constructor is private or protected, an entry module left out of EntryModule (the
 *         S_ENTRY_SOURCES check flags a tsdown entry missing from S_ENTRY_SOURCES; nothing ties
 *         EntryModule to that list).
 *   B(i)  a list entry in the set declaredNames() collects from the dist .d.ts files and
 *         @types/web-bluetooth, or in the set realmNames() collects (both functions are in
 *         __testsupport__/declared-names.ts; each one's doc comment says what it collects).
 *         declaredNames() skips `private` and #private members, so B(i) passes on an entry the .d.ts
 *         declares only as a `private` member. Both read declarations and the realm, not data flow:
 *         a wire key, a DOM member Node's realm lacks, a key read through `any`, a computed member
 *         name, a name a template literal type builds or a property of a nested realm object off
 *         those chains is not in either set, among other misses.
 *   B(ii) esbuild run with NPM_MINIFY_OPTIONS renames exactly the list among its probe names: the
 *         B(i) names, the list and the `_n` and `n_` variants of each entry, each read unquoted when it
 *         is an identifier and quoted otherwise. A probe name that is ON the list passes here; B(i) is
 *         the arm that flags a listed name its sets hold. A pattern broader than the list that matches
 *         no probe name passes. An option set in renderChunk outside NPM_MINIFY_OPTIONS is not seen
 *         here (A sees its effect on the members A checks).
 *   A     the built ESM and CJS of each dual exports entry. For each exported class, and each base its
 *         `extends` clause names by an identifier with one dist .d.ts class declaration (walked up):
 *         each method, accessor and static declared there is present, except a `private` one, an
 *         optional (`?`) one and, when the exported class is abstract, an abstract one. For each
 *         exported object: each member declared without `?` in the dist .d.ts `declare const` inline
 *         type literal or non-const enum of the export's own name is present. Known miss: instance
 *         fields and parameter properties (no instance is built); the excepted members above (the
 *         .d.ts does not promise them at runtime); a base declared outside the dist .d.ts (`Error`)
 *         or named by an expression; an object typed through a type reference or exported under
 *         another name than its declaration's; computed names. B(i) and B(ii) read the names of
 *         non-private fields and of the referenced declarations' non-private members; B(i) and A
 *         skip computed names.
 * The gate builds packages before tests; a missing dist fails here loudly.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { transformSync } from 'esbuild';
import type { ClassDeclaration} from 'typescript/ast';
import { ModifierFlags, SyntaxKind, getNameOfDeclaration, isExpressionWithTypeArguments, isGetAccessorDeclaration, isIdentifier, isMethodDeclaration, isPropertyDeclaration, isSetAccessorDeclaration } from 'typescript/ast';
import config, { MANGLED_INTERNAL_PROPS, NPM_MINIFY_OPTIONS } from '../tsdown.config';
import { ROOT, distDeclarations, has, isOptional, nameSources, nameText } from './__testsupport__/declared-names';
import type * as autoModule from '../src/auto';
import type * as detectModule from '../src/detect/index';
import type * as devicesModule from '../src/devices/index';
import type * as globalModule from '../src/global';
import type * as indexModule from '../src/index';
import type * as batteryModule from '../src/profiles/battery';
import type * as deviceInfoModule from '../src/profiles/device-info';
import type * as heartRateModule from '../src/profiles/heart-rate';
import type * as profilesModule from '../src/profiles/index';
import type * as nordicUartModule from '../src/profiles/nordic-uart';
import type * as serialFfe0Module from '../src/profiles/serial-ffe0';
import type * as testingModule from '../src/testing/index';

// ---- S: compile-time arm

/** The 12 tsdown entry sources; a runtime check below ties this list to tsdown.config.ts `entry`. */
const S_ENTRY_SOURCES = [
  'src/auto.ts',
  'src/detect/index.ts',
  'src/devices/index.ts',
  'src/global.ts',
  'src/index.ts',
  'src/profiles/battery.ts',
  'src/profiles/device-info.ts',
  'src/profiles/heart-rate.ts',
  'src/profiles/index.ts',
  'src/profiles/nordic-uart.ts',
  'src/profiles/serial-ffe0.ts',
  'src/testing/index.ts',
] as const;

// The same 12 modules; keep both lists in step when an entry is added.
type EntryModule =
  | typeof autoModule
  | typeof detectModule
  | typeof devicesModule
  | typeof globalModule
  | typeof indexModule
  | typeof batteryModule
  | typeof deviceInfoModule
  | typeof heartRateModule
  | typeof profilesModule
  | typeof nordicUartModule
  | typeof serialFfe0Module
  | typeof testingModule;

/** String keys only; an index signature's `string` key is dropped. */
type Named<K> = K extends string ? (string extends K ? never : K) : never;
/** Keys of an object or function value, plus the instance keys when it is a class with a public constructor. */
type MemberNames<V> = V extends abstract new (...args: never) => infer I
  ? Named<keyof V> | Named<keyof I>
  : V extends object
    ? Named<keyof V>
    : never;
type ExportedMemberNames<M> = M extends unknown ? { [K in keyof M]-?: MemberNames<M[K]> }[keyof M] : never;
type PublicMemberName = ExportedMemberNames<EntryModule>;
type MangledName = (typeof MANGLED_INTERNAL_PROPS)[number];

// A type error here: the list widened to string[], or an entry is in PublicMemberName (S in the header).
const listKeepsLiteralNames: string extends MangledName ? never : true = true;
const noExportedMemberIsMangled: [Extract<MangledName, PublicMemberName>] extends [never]
  ? true
  : { mangledPublicName: Extract<MangledName, PublicMemberName> } = true;

// ---- A: built members

/**
 * A's class members: [prototype names, constructor names]. The methods and accessors, and the
 * statics, of `cls` and of each base its `extends` identifier names with one dist .d.ts class
 * declaration; not a `private` or optional one, nor an abstract one when `cls` is abstract.
 */
function classMembers(cls: ClassDeclaration, problems: Array<string>): [Set<string>, Set<string>] {
  const proto = new Set<string>();
  const statics = new Set<string>();
  const concrete = !has(cls, ModifierFlags.Abstract);
  for (let c: ClassDeclaration | undefined = cls; c; ) {
    for (const m of c.members) {
      const name = nameText(getNameOfDeclaration(m));
      if (name === undefined || has(m, ModifierFlags.Private) || isOptional(m)) {continue;}
      if (has(m, ModifierFlags.Abstract) && !concrete) {continue;}
      const callable = isMethodDeclaration(m) || isGetAccessorDeclaration(m) || isSetAccessorDeclaration(m);
      if (has(m, ModifierFlags.Static)) {
        if (callable || isPropertyDeclaration(m)) {statics.add(name);}
      } else if (callable) {
        proto.add(name);
      }
    }
    const base: string | undefined = c.heritageClauses
      ?.find((h) => h.token === SyntaxKind.ExtendsKeyword)
      ?.types.map((t) => (isExpressionWithTypeArguments(t) && isIdentifier(t.expression) ? t.expression.text : ''))[0];
    const bases: Array<ClassDeclaration> = base ? (distDeclarations().classes.get(base) ?? []) : [];
    if (bases.length > 1) {problems.push(`${cls.name?.text}: ${bases.length} declarations of base ${base}`);}
    c = bases.length === 1 ? bases[0] : undefined;
  }
  return [proto, statics];
}

interface BuiltCheck {
  readonly checked: Array<string>;
  readonly missing: Array<string>;
  readonly skippedEntries: Array<string>;
}

async function checkBuiltMembers(): Promise<BuiltCheck> {
  const pkg: { exports: Record<string, Record<string, string>> } = JSON.parse(
    readFileSync(join(ROOT, 'package.json'), 'utf8'),
  );
  const req = createRequire(import.meta.url);
  const { classes, objects } = distDeclarations();
  const checked: Array<string> = [];
  const missing: Array<string> = [];
  const skippedEntries: Array<string> = [];
  for (const [entry, conditions] of Object.entries(pkg.exports)) {
    if (!conditions.import || !conditions.require) {
      skippedEntries.push(entry);
      continue;
    }
    for (const format of ['esm', 'cjs'] as const) {
      const abs = join(ROOT, format === 'esm' ? conditions.import : conditions.require);
      const mod: Record<string, unknown> = format === 'esm' ? await import(pathToFileURL(abs).href) : req(abs);
      const expectIn = (owner: string, name: string, holder: object): void => {
        const record = `${entry}:${format} ${owner}.${name}`;
        checked.push(record);
        if (!(name in holder)) {missing.push(record);}
      };
      for (const [exportName, value] of Object.entries(mod)) {
        if (typeof value === 'function' && /^class\b/.test(Function.prototype.toString.call(value))) {
          const decls = classes.get(exportName) ?? [];
          if (decls.length !== 1) {
            missing.push(`${entry}:${format} ${exportName}: ${decls.length} .d.ts class declarations, expected 1`);
            continue;
          }
          const [proto, statics] = classMembers(decls[0], missing);
          const prototype: unknown = Reflect.get(value, 'prototype');
          if (typeof prototype !== 'object' || prototype === null) {
            missing.push(`${entry}:${format} ${exportName}: no prototype object`);
            continue;
          }
          for (const name of proto) {expectIn(exportName, name, prototype);}
          for (const name of statics) {expectIn(exportName, name, value);}
        } else if (typeof value === 'object' && value !== null) {
          for (const m of objects.get(exportName) ?? []) {
            const name = nameText(getNameOfDeclaration(m));
            if (name !== undefined && !isOptional(m)) {expectIn(exportName, name, value);}
          }
        }
      }
    }
  }
  return { checked, missing: missing.sort(), skippedEntries };
}

// ---- tests

describe('npm ESM/CJS property renaming against the declared surface (each arm and its misses: header)', () => {
  it('S: the compile-time arm is part of this file (its errors surface in npm run typecheck)', () => {
    expect(listKeepsLiteralNames).toBe(true);
    expect(noExportedMemberIsMangled).toBe(true);
  });

  it('S: S_ENTRY_SOURCES equals the tsdown.config.ts entry sources (EntryModule is kept in step by hand)', () => {
    const entry = config.entry;
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new Error('tsdown.config.ts `entry` is not an object map');
    }
    expect(Object.values(entry).flat().sort()).toEqual([...S_ENTRY_SOURCES]);
  });

  it('B(i): each name source holds its anchor name', () => {
    const sources = nameSources();
    expect(['getLastDisconnectReason', 'BeacioDevice'].filter((n) => !sources.dts.has(n))).toEqual([]);
    expect(sources.webBluetooth.has('getPrimaryService')).toBe(true);
    expect(sources.realm.has('hasOwnProperty')).toBe(true);
  });

  it('B(i): no MANGLED_INTERNAL_PROPS entry is in declaredNames() of dist .d.ts or @types/web-bluetooth (private members skipped) or in realmNames()', () => {
    const sources = nameSources();
    const collisions = MANGLED_INTERNAL_PROPS.filter((n: string) => Object.values(sources).some((s) => s.has(n))).map(
      (n: string) => `${n} (${Object.entries(sources).filter(([, s]) => s.has(n)).map(([k]) => k).join(', ')})`,
    );
    expect(collisions).toEqual([]);
  });

  it('B(ii): esbuild with NPM_MINIFY_OPTIONS renames exactly the MANGLED_INTERNAL_PROPS names among its probe names', () => {
    const probe = new Set<string>(MANGLED_INTERNAL_PROPS);
    for (const source of Object.values(nameSources())) {for (const n of source) {probe.add(n);}}
    for (const n of MANGLED_INTERNAL_PROPS) {probe.add(`_${n}`).add(`${n}_`);}
    const identifier = /^[\p{ID_Start}$_][\p{ID_Continue}$‌‍]*$/u;
    const reads = [...probe].map((n) => (identifier.test(n) ? `o.${n}` : `o[${JSON.stringify(n)}]`));
    const result = transformSync(`export function probe(o) {\n  return [\n${reads.join(',\n')}];\n}\n`, {
      ...NPM_MINIFY_OPTIONS,
      mangleCache: {},
    });
    const renamed = Object.entries(result.mangleCache ?? {})
      .filter(([, v]) => typeof v === 'string')
      .map(([k]) => k);
    expect(renamed.sort()).toEqual([...MANGLED_INTERNAL_PROPS].sort());
  });

  it('A: the built ESM and CJS keep the members A checks (classes: not private, not optional, abstract only on a concrete class; objects: declared without ?)', async () => {
    const { checked, missing, skippedEntries } = await checkBuiltMembers();
    expect(skippedEntries).toEqual(['./browser-auto']);
    for (const format of ['esm', 'cjs']) {
      expect(checked.some((r) => r.startsWith(`.:${format} BeacioDevice.getLastDisconnectReason`))).toBe(true);
    }
    expect(missing).toEqual([]);
  });
});
