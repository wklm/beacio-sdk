import { parseSource } from '../../../core/tests/__testsupport__/typescript.mjs';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Node, Statement} from 'typescript/ast';
import { isCallExpression, isImportDeclaration, isNoSubstitutionTemplateLiteral, isPropertyAccessExpression, isStringLiteral, isTemplateExpression } from 'typescript/ast';

// Read cooked resource templates from the entrypoint and its local resource modules.
// Interpolations stay as placeholders, matching the snippets the test has always compiled.
export function resourceTexts(entrypoint: string): Map<string, string> {
  const texts = new Map<string, string>();
  const visited = new Set<string>();
  const collect = (node: Node, out: Array<string>): void => {
    if (isNoSubstitutionTemplateLiteral(node)) {
      out.push(node.text);
    } else if (isTemplateExpression(node)) {
      out.push(node.head.text + node.templateSpans.map((s) => '${…}' + s.literal.text).join(''));
    } else {
      node.forEachChild((child) => collect(child, out));
    }
  };
  const readModule = (path: string): void => {
    if (visited.has(path)) {return;}
    visited.add(path);
    const source = parseSource(path, readFileSync(path, 'utf8'));
    const visit = (node: Node): void => {
      if (
        isCallExpression(node)
        && isPropertyAccessExpression(node.expression)
        && node.expression.name.text === 'resource'
        && node.arguments.length > 0
        && isStringLiteral(node.arguments[0])
      ) {
        const uri = node.arguments[0].text;
        if (texts.has(uri)) {throw new Error(`Duplicate resource: ${uri}`);}
        const out: Array<string> = [];
        collect(node, out);
        texts.set(uri, out.join('\n'));
      }
      node.forEachChild(visit);
    };
    // Follow local resource imports instead of scanning unrelated source files.
    const visitStatement = (node: Statement): void => {
      if (isImportDeclaration(node) && isStringLiteral(node.moduleSpecifier)) {
        const specifier = node.moduleSpecifier.text;
        if (specifier.startsWith('./')) {
          readModule(resolve(dirname(path), specifier.replace(/\.js$/, '.ts')));
        }
      } else {
        visit(node);
      }
    };
    source.statements.forEach(visitStatement);
  };
  readModule(resolve(entrypoint));
  return texts;
}

// The type after `[key]:` in the sketch, up to the brace that closes `characteristics: {`.
export function sketchEntry(sketchBlock: string): string {
  const key = sketchBlock.indexOf('[key]:');
  if (key < 0) {return '';}
  const from = key + '[key]:'.length;
  let depth = 0;
  for (let i = from; i < sketchBlock.length; i++) {
    if ('{(['.includes(sketchBlock[i])) {depth += 1;}
    if ('})]'.includes(sketchBlock[i])) {
      if (depth === 0) {return sketchBlock.slice(from, i).trim();}
      depth -= 1;
    }
  }
  return '';
}

// The config type the sketch passes to defineProfile: the object type from
// `defineProfile({` to its closing brace, without comments, with `[key]:`
// written as an index signature.
export function sketchConfig(sketchBlock: string): string {
  const text = sketchBlock.replaceAll(/\/\/.*$/gm, '');
  const open = text.indexOf('defineProfile({');
  if (open < 0) {return '';}
  const from = open + 'defineProfile('.length;
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    if ('{(['.includes(text[i])) {depth += 1;}
    if ('})]'.includes(text[i])) {depth -= 1;}
    if (depth === 0) {return text.slice(from, i + 1).replace('[key]:', '[key: string]:');}
  }
  return '';
}

// Splits on the commas that are not inside (), {} or [].
function splitTopLevel(text: string): Array<string> {
  const parts: Array<string> = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if ('({['.includes(text[i])) {depth += 1;}
    if (')}]'.includes(text[i])) {depth -= 1;}
    if (text[i] === ',' && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((p) => p.trim()).filter((p) => p !== '');
}

// The sketch's `p.<method>(...): <type>` lines as function types. An
// unannotated parameter is the characteristic key (K); a line without
// `: <type>` returns void.
interface SketchMethod {
  name: string;
  type: string;
}

export function sketchMethods(sketchBlock: string): Array<SketchMethod> {
  const methods: Array<SketchMethod> = [];
  for (const line of sketchBlock.split('\n')) {
    const call = /^(?:await )?p\.(\w+)\(/.exec(line);
    if (!call) {continue;}
    const open = call[0].length - 1;
    let depth = 0;
    let close = line.length;
    for (let i = open; i < line.length; i++) {
      if ('({['.includes(line[i])) {depth += 1;}
      if (')}]'.includes(line[i])) {depth -= 1;}
      if (depth === 0) {
        close = i;
        break;
      }
    }
    const params = splitTopLevel(line.slice(open + 1, close)).map((p) => (/^\w+\??\s*:/.test(p) ? p : `${p}: K`));
    const rest = line.slice(close + 1).replace(/\/\/.*$/, '').trim();
    const returns = rest.startsWith(':') ? rest.slice(1).trim() : 'void';
    methods.push({ name: call[1], type: `(${params.join(', ')}) => ${returns}` });
  }
  return methods;
}

// The profile declarations needed to compile the schema's defineProfile signature.
export function schemaProfileDeclarations(schema: string): {
  signatures: Array<string>;
  declarations: Array<string>;
  baseProfile: Array<string>;
} {
  const lines = schema.split('\n');
  const signatures = lines.filter((line) => /^export function defineProfile\b/.test(line));
  const signatureAt = lines.findIndex((line) => /^export function defineProfile\b/.test(line));
  let declarationsFrom = signatureAt;
  while (declarationsFrom > 0 && lines[declarationsFrom - 1].trim() !== '') {declarationsFrom -= 1;}
  const declarations = signatureAt < 0 ? [] : lines.slice(declarationsFrom, signatureAt);
  const baseProfileAt = lines.findIndex((line) => /^export abstract class BaseProfile\b/.test(line));
  const baseProfileEnd = baseProfileAt < 0 ? -1 : lines.indexOf('}', baseProfileAt);
  const baseProfile = baseProfileEnd < 0
    ? []
    : lines.slice(baseProfileAt, baseProfileEnd + 1)
      .map((line, n) => (n === 0 ? line.replace(/^export abstract class /, 'declare abstract class ') : line));
  return { signatures, declarations, baseProfile };
}
