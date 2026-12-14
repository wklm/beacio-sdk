import { parseSource } from '../../core/tests/__testsupport__/typescript.mjs';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FunctionDeclaration, InterfaceDeclaration, PropertySignatureDeclaration, SourceFile, TypeElement, TypeLiteralNode} from 'typescript/ast';
import { SyntaxKind, isFunctionDeclaration, isInterfaceDeclaration, isPropertySignatureDeclaration } from 'typescript/ast';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerResources } from '../src/resources/index.js';

// beacio://schema hands agents the signatures of initBeacio (@beacio/core/detect) and
// BeacioProvider (@beacio/react). It once typed initBeacio's `key` as required, returning void,
// and listed a BeacioProvider with a required `apiKey` under @beacio/core/detect, which exports
// no such thing: an agent copied `initBeacio({ key: … })`. So the option names and their
// optionality in the served text are compared with the code's own declarations, read from its
// syntax tree; neither side is a hand-written copy.

const PKG_ROOT = join(import.meta.dirname, '..');
const DETECT_INDEX = join(PKG_ROOT, '..', 'core', 'src', 'detect', 'index.ts');
const PROVIDER = join(PKG_ROOT, '..', 'react-sdk', 'src', 'core', 'BeacioProvider.tsx');

type Members = Array<string>; // `name` or `name?`, sorted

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

const membersOf = (file: SourceFile, nodes: ReadonlyArray<TypeElement>): Members =>
  nodes
    .filter((m): m is PropertySignatureDeclaration => isPropertySignatureDeclaration(m))
    .map((m) => `${m.name.getText(file)}${m.postfixToken?.kind === SyntaxKind.QuestionToken ? '?' : ''}`)
    .sort();

/** Every `function name(first: { … }): R` declaration in `text`: its first parameter's members and R. */
function declaredFunctions(text: string, name: string): Array<{ members: Members; returns: string }> {
  const file = parseSource('schema.ts', text);
  return file.statements
    .filter((n): n is FunctionDeclaration => isFunctionDeclaration(n) && n.name?.text === name)
    .map((fn) => {
      const first = fn.parameters[0]?.type;
      if (!first || first.kind !== SyntaxKind.TypeLiteral) {throw new Error(`${name}: first parameter is not an object type`);}
      return { members: membersOf(file, (first as TypeLiteralNode).members), returns: fn.type?.getText(file) ?? '' };
    });
}

/** The members of `interface name` in `text`. */
function interfaceMembers(text: string, fileName: string, name: string): Members {
  const file = parseSource(fileName, text);
  const found = file.statements.filter(
    (n): n is InterfaceDeclaration => isInterfaceDeclaration(n) && n.name.text === name,
  );
  if (found.length !== 1) {throw new Error(`${found.length} interfaces named ${name}`);}
  return membersOf(file, found[0].members);
}

// The provider file is TSX; its props interface is plain TypeScript, so only it is parsed.
const providerProps = (): Members => {
  const src = readFileSync(PROVIDER, 'utf8');
  const block = /interface BeacioProviderProps \{[^}]*\}/.exec(src);
  if (!block) {throw new Error('no BeacioProviderProps in BeacioProvider.tsx');}
  return interfaceMembers(block[0], 'props.ts', 'BeacioProviderProps');
};

const initBeacioReturn = (): string => {
  const file = parseSource('detect.ts', readFileSync(DETECT_INDEX, 'utf8'));
  const fn = file.statements.find(
    (n): n is FunctionDeclaration => isFunctionDeclaration(n) && n.name?.text === 'initBeacio',
  );
  if (!fn?.type) {throw new Error('no typed initBeacio in detect/index.ts');}
  return fn.type.getText(file);
};

describe('beacio://schema signatures match the code', () => {
  it('CONTROL: a required key, a missing option or a void return is caught', () => {
    const real = interfaceMembers(readFileSync(DETECT_INDEX, 'utf8'), 'detect.ts', 'BeacioOptions');
    const planted = declaredFunctions(
      'export function initBeacio(options: { key: string; appStoreUrl?: string; operatorName?: string }): void',
      'initBeacio',
    );
    expect(planted[0].members).not.toEqual(real);
    expect(planted[0].returns).not.toBe(initBeacioReturn());
    const missing = declaredFunctions('export function BeacioProvider(props: { apiKey: string; children: React.ReactNode }): JSX.Element', 'BeacioProvider');
    expect(missing[0].members).not.toEqual(providerProps());
  });

  it('initBeacio: the served options and return type are BeacioOptions and initBeacio as declared', async () => {
    const found = declaredFunctions(await served('beacio://schema'), 'initBeacio');
    expect(found).toHaveLength(1);
    expect(found[0].members).toEqual(interfaceMembers(readFileSync(DETECT_INDEX, 'utf8'), 'detect.ts', 'BeacioOptions'));
    expect(found[0].returns).toBe(initBeacioReturn());
  });

  it('BeacioProvider: served once, with the props BeacioProviderProps declares', async () => {
    const found = declaredFunctions(await served('beacio://schema'), 'BeacioProvider');
    expect(found).toHaveLength(1);
    expect(found[0].members).toEqual(providerProps());
  });

  it('every function listed under @beacio/core/detect is exported by it', async () => {
    const text = await served('beacio://schema');
    const section = text.split('// @beacio/core/detect')[1] ?? '';
    const names = [...section.matchAll(/^export function (\w+)/gm)].map((m) => m[1]);
    expect(names.length).toBeGreaterThan(0);
    const exported = readFileSync(DETECT_INDEX, 'utf8');
    expect(names.filter((n) => !new RegExp(`\\b${n}\\b,|export (?:async )?function ${n}\\b`).test(exported))).toEqual([]);
  });
});
