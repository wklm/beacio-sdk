import { posix } from 'node:path';
import { traverse } from '@babel/types';
import { safeSourcePath } from '../../tools/patch-existing-app.js';
import { htmlScripts, parseClient } from '../../tools/source-analysis.js';
import { HTML_ENTRY_CANDIDATES } from './framework-detect.js';

/** Follow runtime module references with literal paths. Both classic and module
 * scripts can call import() inside an event handler. Never evaluate an expression. */
function imports(text: string, path: string, module: boolean, follow: (src: string) => void) {
  if (!/import|export/.test(text)) {return;}
  try {
    const ast = parseClient(text, path, module ? 'module' : 'script');
    traverse(ast, node => {
      if (node.type !== 'ImportExpression') {return;}
      const { source } = node;
      if (source.type === 'StringLiteral') {follow(source.value);}
      if (source.type === 'TemplateLiteral' && !source.expressions.length) {
        const path = source.quasis[0].value.cooked;
        if (path) {follow(path);}
      }
    });
    if (!module) {return;}
    for (const node of ast.program.body) {
      if (node.type === 'ImportDeclaration') {
        if (node.importKind === 'type' || (node.specifiers.length &&
          node.specifiers.every(s => s.type === 'ImportSpecifier' && s.importKind === 'type'))) {continue;}
        follow(node.source.value);
      } else if (node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') {
        if (!node.source || node.exportKind === 'type') {continue;}
        if (node.type === 'ExportNamedDeclaration' && node.specifiers.length &&
          node.specifiers.every(s => s.type === 'ExportSpecifier' && s.exportKind === 'type')) {continue;}
        follow(node.source.value);
      }
    }
  } catch {
    // Unknown syntax cannot establish linkage. Unresolved BLE sources need manual review.
  }
}

/**
 * Use only the bounded source snapshot. Never read a file or fetch a URL from a
 * script reference. Build systems can resolve additional routes and imports.
 */
export function entryLinks(sources: ReadonlyArray<{ path: string; text: string }>) {
  const files = new Map(sources.map(({ path, text }) => [path, text]));
  const pages = sources.filter(({ path }) => /\.html?$/i.test(path));
  // A standalone snippet can be checked directly. Do not invent a framework's entry.
  if (!pages.length) {return new Set(sources.length === 1 ? [sources[0].path] : []);}
  const entry = HTML_ENTRY_CANDIDATES.find(path => files.has(path)) ??
    (pages.length === 1 ? pages[0].path : undefined);
  const linked = new Set<string>();
  if (!entry) {return linked;}
  linked.add(entry);
  const html = htmlScripts(files.get(entry) ?? '');
  let remaining = 512;
  if (html.customBase || html.refs.length > remaining) {return linked;}
  const nested = entry.includes('/');
  const modules = new Set<string>();
  function link(parent: string, reference: string, module: boolean, fromImport = false) {
    if (--remaining < 0 || reference.length > 512) {return;}
    const src = reference.split(/[?#]/)[0];
    if (fromImport && !/^(?:\.{1,2})?\//.test(src)) {return;}
    if (!/^[\w./ -]+\.(?:[cm]?[jt]sx?|vue|svelte)$/i.test(src) || src.includes('//')) {return;}
    if (src.startsWith('/') && nested) {return;}
    const path = src.startsWith('/') ? src.slice(1) : posix.join(posix.dirname(parent), src);
    if (!safeSourcePath(path) || !files.has(path)) {return;}
    linked.add(path);
    if (module) {modules.add(path);}
  }
  for (const ref of html.refs) {link(entry, ref.src, ref.module);}
  for (const part of html.parts) {
    imports(part.text, entry, part.module, src => link(entry, src, true, true));
  }
  // Iterating the Set also visits newly discovered modules once, including cycles.
  for (const path of linked) {
    if (path === entry) {continue;}
    if (remaining <= 0) {break;}
    imports(files.get(path) ?? '', path, modules.has(path), src => link(path, src, true, true));
  }
  return linked;
}
