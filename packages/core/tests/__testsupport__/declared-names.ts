/**
 * The dist .d.ts walk and the realm sweep that tests/dist-public-member-names.test.ts reads
 * (the B(i) name sets, which B(ii) also probes, and A's class and object declarations). That file's
 * header says what each arm matches and misses.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve, sep } from 'node:path';
import type { ClassDeclaration, Declaration, EnumMember, Node, SourceFile, TypeElement} from 'typescript/ast';
import { ModifierFlags, SyntaxKind, getCombinedModifierFlags, getNameOfDeclaration, isClassDeclaration, isClassExpression, isConstructorDeclaration, isEnumDeclaration, isExportSpecifier, isFunctionDeclaration, isIdentifier, isImportSpecifier, isInterfaceDeclaration, isLiteralTypeNode, isMethodDeclaration, isMethodSignatureDeclaration, isModuleDeclaration, isNumericLiteral, isPropertyDeclaration, isPropertySignatureDeclaration, isStringLiteral, isTypeAliasDeclaration, isTypeLiteralNode, isVariableDeclaration, isVariableStatement } from 'typescript/ast';
import { parseSource } from './typescript.mjs';

/** The packages/core directory. */
export const ROOT = resolve(import.meta.dirname, '..', '..');
const DIST = join(ROOT, 'dist');

function distFiles(pattern: RegExp): Array<string> {
  if (!existsSync(DIST)) {
    throw new Error(`Missing build output ${DIST} — run \`npm run build -w packages/core\` first.`);
  }
  return readdirSync(DIST, { recursive: true, encoding: 'utf8' })
    .map((rel) => rel.split(sep).join('/'))
    .filter((rel) => pattern.test(rel))
    .sort();
}

export function nameText(name: Node | undefined): string | undefined {
  if (name && (isIdentifier(name) || isStringLiteral(name) || isNumericLiteral(name))) {return name.text;}
  return undefined;
}

const flags = (node: Declaration): number => getCombinedModifierFlags(node);
export const has = (node: Declaration, flag: ModifierFlags): boolean => (flags(node) & flag) !== 0;
export const isOptional = (node: Node): boolean =>
  (isPropertySignatureDeclaration(node) ||
    isMethodSignatureDeclaration(node) ||
    isPropertyDeclaration(node) ||
    isMethodDeclaration(node)) &&
  node.postfixToken?.kind === SyntaxKind.QuestionToken;

/**
 * B(i)'s .d.ts names, anywhere in `sf`: the Identifier, string or numeric name of each member of a
 * class, interface, type literal or enum that is not `private` (a #private or computed name is not
 * read); each parameter property that is not `private`; the text of each string literal type; the
 * name of each class, function, variable, enum, interface, type alias and namespace or module
 * declaration; both names of each import or export specifier.
 */
function declaredNames(sf: SourceFile, into: Set<string>): void {
  const add = (name: Node | undefined): void => {
    const text = nameText(name);
    if (text !== undefined) {into.add(text);}
  };
  const visit = (node: Node): void => {
    if (
      isClassDeclaration(node) ||
      isClassExpression(node) ||
      isInterfaceDeclaration(node) ||
      isTypeLiteralNode(node) ||
      isEnumDeclaration(node)
    ) {
      for (const member of node.members) {
        if (!has(member, ModifierFlags.Private)) {add(getNameOfDeclaration(member));}
        if (isConstructorDeclaration(member)) {
          for (const p of member.parameters) {
            if (has(p, ModifierFlags.ParameterPropertyModifier) && !has(p, ModifierFlags.Private)) {add(p.name);}
          }
        }
      }
    }
    if (isLiteralTypeNode(node) && isStringLiteral(node.literal)) {into.add(node.literal.text);}
    if (
      isClassDeclaration(node) ||
      isFunctionDeclaration(node) ||
      isVariableDeclaration(node) ||
      isEnumDeclaration(node) ||
      isInterfaceDeclaration(node) ||
      isTypeAliasDeclaration(node) ||
      isModuleDeclaration(node)
    ) {
      add(node.name);
    }
    if (isExportSpecifier(node) || isImportSpecifier(node)) {
      add(node.name);
      add(node.propertyName);
    }
    node.forEachChild(visit);
  };
  visit(sf);
}

export interface DistDeclarations {
  readonly names: Set<string>;
  readonly classes: Map<string, Array<ClassDeclaration>>;
  /** The members of each `declare const X: { ... }` and non-const `declare enum X`, by name. */
  readonly objects: Map<string, Array<TypeElement | EnumMember>>;
}

let distCache: DistDeclarations | undefined;
export function distDeclarations(): DistDeclarations {
  if (distCache) {return distCache;}
  const names = new Set<string>();
  const classes = new Map<string, Array<ClassDeclaration>>();
  const objects = new Map<string, Array<TypeElement | EnumMember>>();
  const addObject = (name: string, members: ReadonlyArray<TypeElement | EnumMember>): void => {
    objects.set(name, [...(objects.get(name) ?? []), ...members]);
  };
  for (const rel of distFiles(/\.d\.ts$/)) {
    const file = join(DIST, rel);
    const sf = parseSource(file, readFileSync(file, 'utf8'));
    declaredNames(sf, names);
    for (const st of sf.statements) {
      if (isClassDeclaration(st) && st.name) {
        classes.set(st.name.text, [...(classes.get(st.name.text) ?? []), st]);
      } else if (isEnumDeclaration(st) && !has(st, ModifierFlags.Const)) {
        addObject(st.name.text, st.members);
      } else if (isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) {
          if (isIdentifier(d.name) && d.type && isTypeLiteralNode(d.type)) {addObject(d.name.text, d.type.members);}
        }
      }
    }
  }
  distCache = { names, classes, objects };
  return distCache;
}

function webBluetoothNames(): Set<string> {
  const pkg = createRequire(join(ROOT, 'package.json')).resolve('@types/web-bluetooth/package.json');
  const file = join(dirname(pkg), 'index.d.ts');
  const names = new Set<string>();
  declaredNames(parseSource(file, readFileSync(file, 'utf8')), names);
  return names;
}

/**
 * B(i)'s realm names: the own property names along the prototype chains of globalThis, of each value
 * an own property of globalThis holds (a getter that throws adds no chain), and of each such
 * function's `.prototype`.
 */
function realmNames(): Set<string> {
  const names = new Set<string>();
  const seen = new Set<object>();
  const isRef = (v: unknown): v is object => (typeof v === 'object' && v !== null) || typeof v === 'function';
  const addChain = (start: unknown): void => {
    let o = start;
    while (isRef(o) && !seen.has(o)) {
      seen.add(o);
      for (const n of Object.getOwnPropertyNames(o)) {names.add(n);}
      o = Object.getPrototypeOf(o);
    }
  };
  addChain(globalThis);
  for (const key of Object.getOwnPropertyNames(globalThis)) {
    try {
      const value: unknown = Reflect.get(globalThis, key);
      addChain(value);
      if (typeof value === 'function') {addChain(Reflect.get(value, 'prototype'));}
    } catch {
      // A global getter that throws contributes only its own name, added above.
    }
  }
  return names;
}

export function nameSources(): Record<'dts' | 'webBluetooth' | 'realm', Set<string>> {
  return { dts: distDeclarations().names, webBluetooth: webBluetoothNames(), realm: realmNames() };
}
