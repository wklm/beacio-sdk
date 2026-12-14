import { parse } from '@babel/parser';
import {
  isAwaitExpression, isBinding, isBlockStatement, isCallExpression,
  isExpressionStatement, isFunction, isIdentifier, isIfStatement,
  isMemberExpression, isOptionalCallExpression, isOptionalMemberExpression,
  isObjectExpression, isObjectProperty, isProgram, isStringLiteral, isUnaryExpression, isVariableDeclaration,
  traverse,
} from '@babel/types';
import type { CallExpression, Node, OptionalCallExpression, StringLiteral } from '@babel/types';
import { parse as parseHTML } from 'parse5';
import type { DefaultTreeAdapterMap } from 'parse5';
import { z } from 'zod';
import { errorUrl, remediation } from '../errors.js';
import type { FindingCode } from '../errors.js';
import { bindings, isBluetooth } from './source-bindings.js';
import { checkCurtain, inspectProtocol } from './curtain-check.js';
import { inspectGattAccess } from './gatt-access.js';
import { checkGrants, memberName, span, usedServices } from './grants.js';

export const MAX_SOURCE_SIZE = 256 * 1024;
export const findingSchema = z.object({
  code: z.enum(Object.keys(remediation) as Array<FindingCode>),
  severity: z.enum(['review', 'error']),
  line: z.number().optional(),
  fix: z.string(),
  service_uuids: z.array(z.string()).optional(),
  source_url: z.url(),
});
export type Finding = z.infer<typeof findingSchema>;
export const editSchema = z.object({
  op: z.literal('replace'), start: z.number(), end: z.number(), find: z.string(), insert: z.string(),
  note: z.string(),
});
type Edit = z.infer<typeof editSchema>;
export const operation = z.enum(['central', 'sdk', 'scan', 'connection', 'notifications', 'beacons', 'programs', 'peripheral', 'curtain']);
export type Operation = z.infer<typeof operation>;

export function finding(code: FindingCode, line?: number, missing?: Array<string>): Finding {
  const review = code.startsWith('curtain_') || code === 'unguarded_write'
    || ['ambiguous', 'existing_grant', 'dynamic_service', 'syntax', 'incomplete', 'too_large', 'unverified_link'].includes(code);
  return {
    code, severity: review ? 'review' : 'error', fix: remediation[code],
    source_url: errorUrl(code),
    ...(line ? { line } : {}),
    ...(missing?.length ? { service_uuids: missing.slice(0, 32) } : {}),
  };
}

export interface Analysis {
  operations: Array<Operation>;
  findings: Array<Finding>;
  edits: Array<Edit>;
  omitted?: { count: number; errors: number };
}

/** Keep the first errors ahead of reviews while bounding retained findings
 * throughout analysis, including later scripts, protocol and intent checks. */
export function recordFinding(report: Analysis, issue: Finding) {
  const { findings } = report;
  const review = issue.severity === 'error' ? findings.findIndex(f => f.severity === 'review') : -1;
  if (review < 0) {findings.push(issue);}
  else {findings.splice(review, 0, issue);}
  if (findings.length <= 32) {return;}
  const dropped = findings.pop();
  report.omitted ??= { count: 0, errors: 0 };
  report.omitted.count++;
  if (dropped?.severity === 'error') {report.omitted.errors++;}
}

interface SourcePart {
  text: string;
  offset: number;
  line: number;
}

/** HTML and framework files can contain inert script-looking text and data blocks. */
export function htmlScripts(html: string) {
  const parts: Array<SourcePart & { module: boolean }> = [];
  const refs: Array<{ src: string; module: boolean }> = [];
  let customBase = false;
  const stack: Array<DefaultTreeAdapterMap['node']> = [parseHTML(html, { sourceCodeLocationInfo: true })];
  while (stack.length) {
    const node = stack.pop();
    if (!node) {break;}
    if ('childNodes' in node) {stack.push(...node.childNodes);}
    if (!('tagName' in node)) {continue;}
    if (node.tagName === 'base' && node.attrs.some(a => a.name === 'href')) {customBase = true;}
    if (node.tagName !== 'script' || node.namespaceURI !== 'http://www.w3.org/1999/xhtml') {continue;}
    const type = node.attrs.find(a => a.name === 'type')?.value.trim().toLowerCase();
    if (type && !['module', 'text/javascript', 'application/javascript'].includes(type)) {continue;}
    const module = type === 'module';
    if (!module && node.attrs.some(a => a.name === 'nomodule')) {continue;}
    const src = node.attrs.find(a => a.name === 'src');
    if (src) {
      refs.push({ src: src.value.split(/[?#]/)[0], module });
      continue;
    }
    const pos = node.sourceCodeLocation;
    if (pos?.startTag && pos.endTag) {
      const offset = pos.startTag.endOffset;
      parts.push({ text: html.slice(offset, pos.endTag.startOffset), offset, line: pos.startTag.endLine, module });
    }
  }
  return { parts, refs: customBase ? [] : refs, customBase };
}

export function scriptSources(html: string) {
  return htmlScripts(html).refs.map(ref => ref.src);
}

function staleAlert(node: Node): StringLiteral | undefined {
  if (!isIfStatement(node)) {return;}
  const negative = isUnaryExpression(node.test, { operator: '!' }) && isBluetooth(node.test.argument);
  const legacy = isCallExpression(node.test) && isIdentifier(node.test.callee, { name: 'iOS_BLEnotWorking' });
  const guard = negative || legacy ? node.consequent : isBluetooth(node.test) ? node.alternate : null;
  if (!guard) {return;}
  const body = isBlockStatement(guard) ? guard.body : [guard];
  for (const statement of body) {
    if (!isExpressionStatement(statement) || !isCallExpression(statement.expression)) {continue;}
    const alert = statement.expression;
    const arg = alert.arguments[0];
    if (!isIdentifier(alert.callee, { name: 'alert' }) || !isStringLiteral(arg) || /beacio/i.test(arg.value)) {continue;}
    if (/(?:Web BLE browser|Web Bluetooth.+Bluefy|Bluefy.+Web Bluetooth)/i.test(arg.value)
      || (/Web Bluetooth/i.test(arg.value) && /iOS|iPhone|iPad|Safari/i.test(arg.value)
        && /unavailable|unsupported|not (?:available|support|work)|impossible|cannot|can't|doesn’t support|doesn't support/i.test(arg.value))) {return arg;}
  }
}

const roles = new Map<string, Operation>([
  ['requestBackgroundConnection', 'connection'], ['connect', 'connection'],
  ['registerCharacteristicNotifications', 'notifications'], ['subscribe', 'notifications'],
  ['registerBeaconScanning', 'beacons'], ['scan', 'beacons'], ['declareProgram', 'programs'],
  ['advertise', 'peripheral'], ['startAdvertising', 'peripheral'],
]);

/** Follow imports and check BLE calls with the same grammar, including Angular decorators. */
export function parseClient(text: string, path: string, sourceType: 'module' | 'script' | 'unambiguous') {
  const typed = /\.[cm]?ts$/i.test(path);
  return parse(text, {
    sourceType, createImportExpressions: true,
    plugins: typed ? ['typescript', 'decorators-legacy']
      : /\.tsx$/i.test(path) ? ['typescript', 'decorators-legacy', 'jsx'] : ['typescript', 'jsx'],
  });
}

type Protocol = ReturnType<typeof inspectProtocol>;

function inspect(part: SourcePart, result: Analysis, path: string, page: Array<Protocol>) {
  const { text, offset, line } = part;
  // Generic aliases such as connect only count on a manager reached through a Bluetooth or beacio binding.
  if (!/bluetooth|beacio|requestDevice|writeValue|getPrimaryService|getCharacteristic|switchbot-|advertise|startAdvertising|declareProgram|registerBeaconScanning|registerCharacteristicNotifications|requestBackgroundConnection/i.test(text)) {return;}
  const ast = parseClient(text, path, 'unambiguous');
  const nodes: Array<Node> = [];
  const shadowed = new Set<string>();
  const parentOf = new Map<Node, Node>();
  const scopes = new Map<Node, Node>();
  traverse(ast, (node, parents) => {
    nodes.push(node);
    const parent = parents.at(-1)?.node;
    if (parent) {parentOf.set(node, parent);}
    if (isIdentifier(node) && parent && isBinding(node, parent, parents.at(-2)?.node)) {
      shadowed.add(node.name);
    }
    if (isIfStatement(node) || isCallExpression(node) || isOptionalCallExpression(node)) {
      for (let i = parents.length - 1; i >= 0; i--) {
        const scope = parents[i].node;
        if (isFunction(scope) || isProgram(scope)) { scopes.set(node, scope); break; }
      }
    }
  });
  const choices: Array<CallExpression | OptionalCallExpression> = [];
  const uses: Array<CallExpression | OptionalCallExpression> = [];
  let reconnect: number | undefined;
  const bound = bindings(nodes, parentOf);
  const { kind } = bound;
  const at = (node: Node) => line - 1 + (node.loc?.start.line ?? 1);
  const calls = nodes.filter((n): n is CallExpression | OptionalCallExpression => isCallExpression(n) || isOptionalCallExpression(n));
  const script = { ...bound, nodes, calls, parents: parentOf, scopes, at };
  const protocol = inspectProtocol(script, path);
  const { sdk, blocked, excluded } = inspectGattAccess(script, issue => {
    recordFinding(result, finding(issue.code, issue.line, issue.ids));
  });
  if (sdk) {result.operations.push('sdk');}
  page.push(protocol);
  for (const location of protocol.unguarded) {recordFinding(result, finding('unguarded_write', location));}
  for (const location of protocol.unguardedSDK) {recordFinding(result, finding('unguarded_write', location));}
  function edit(node: Node, insert: string, note: string) {
    const { start, end } = span(node);
    const find = text.slice(start, end);
    if (find.length > 4096 || result.edits.length >= 16) {return;}
    result.edits.push({ op: 'replace', start: offset + start, end: offset + end, find, insert, note });
  }
  function recordRole(role: Operation, arg: Node | undefined) {
    result.operations.push(role);
    if (role === 'connection' && isObjectExpression(arg) && arg.properties.some(p => isObjectProperty(p) && !p.computed
      && (isIdentifier(p.key, { name: 'program' }) || isStringLiteral(p.key, { value: 'program' }))
      && (isIdentifier(p.value) || isObjectExpression(p.value)))) {result.operations.push('programs');}
  }
  for (const n of calls) {
    const handler = kind(n.callee);
    if (handler === 'useConnection' || handler === 'requestDevice') {result.operations.push('sdk');}
    if (handler === 'start' || handler === 'requestLEScan') {result.operations.push('scan');}
    const callbackRole = handler && roles.get(handler);
    if (callbackRole) {
      recordRole(callbackRole, n.arguments[0]);
      continue;
    }
    const method = memberName(n.callee);
    if (!method || !(isMemberExpression(n.callee) || isOptionalMemberExpression(n.callee))) {continue;}
    const receiver = kind(n.callee.object);
    if (method === 'requestDevice') {
      if (receiver === 'standard' || receiver === 'vendor') {
        choices.push(n);
        result.operations.push('central');
      } else if (receiver === 'sdk') {result.operations.push('sdk');}
    }
    if ((method === 'requestLEScan' && (receiver === 'standard' || receiver === 'sdk' || receiver === 'vendor'))
      || (method === 'watchAdvertisements' && (receiver === 'device' || receiver === 'sdkDevice' || receiver === 'remembered' || receiver === 'sdkRemembered'))) {
      result.operations.push('scan');
    }
    if ((receiver === 'rememberedGatt' && method === 'connect')
      || (receiver === 'sdkRemembered' && (method === 'connect' || method === 'connectWithRetry'))) {
      result.operations.push(receiver === 'sdkRemembered' ? 'sdk' : 'central');
      reconnect ??= at(n);
    }
    // getPrimaryServices() enumerates the services already granted.
    if (method === 'getPrimaryService' || (method === 'getPrimaryServices' && n.arguments.length)) {uses.push(n);}
    const role = roles.get(method);
    if (role && receiver === (role === 'peripheral' ? 'peripheral' : 'backgroundSync')) {
      recordRole(role, n.arguments[0]);
    }
  }
  if (!choices.length) {
    if (reconnect !== undefined || uses.length) {
      const services = usedServices(uses);
      // A linked module can receive a server from another scope. Never infer
      // which chooser it belongs to or patch across the boundary.
      const code = reconnect === undefined ? 'ambiguous' : 'existing_grant';
      if (!blocked || services.issue !== 'blocked_service') {
        recordFinding(result, finding(services.issue ?? code, reconnect ?? at(uses[0]), services.ids));
      }
    }
    return;
  }
  if (shadowed.has('navigator')) {
    recordFinding(result, finding('ambiguous', at(choices[0])));
    return;
  }
  for (const node of nodes) {
    if (!shadowed.has('alert') && choices.length === 1 && scopes.get(node) === scopes.get(choices[0])) {
      const alert = staleAlert(node);
      if (alert) {
        recordFinding(result, finding('browser_message', at(alert)));
        edit(alert, '"In iPhone or iPad Safari, enable beacio on this site. Setup at https://beacio.com/setup"', remediation.browser_message);
      }
    }
    if ((!isBlockStatement(node) && !isProgram(node)) || !node.body.length) {continue;}
    for (const [index, statement] of node.body.entries()) {
      const expression = isExpressionStatement(statement) ? statement.expression
        : isVariableDeclaration(statement) ? statement.declarations[0].init
          : isIfStatement(statement) ? statement.test : null;
      const awaited = isUnaryExpression(expression, { operator: '!' }) ? expression.argument : expression;
      if (!isAwaitExpression(awaited)) {continue;}
      const call = awaited.argument;
      if ((!isCallExpression(call) && !isOptionalCallExpression(call)) || memberName(call.callee) !== 'getAvailability'
        || (!isMemberExpression(call.callee) && !isOptionalMemberExpression(call.callee)) || !['standard', 'vendor'].includes(kind(call.callee.object) ?? '')) {continue;}
      const next = node.body[index + 1];
      if (choices.some(c => scopes.get(c) === scopes.get(call) && span(c).start > span(call).end && span(c).end <= span((next ?? statement)).end)) {
        recordFinding(result, finding('activation', at(call)));
      }
    }
  }
  const { issue, missing, change } = checkGrants(text, nodes, choices, uses);
  if (issue && (!blocked || issue !== 'blocked_service')) {recordFinding(result, finding(issue, at(choices[0]), missing));}
  // Only rewrite the standard chooser when the receiver is explicit. Aliases still receive findings.
  const target = choices[0].callee;
  if (!excluded && issue && change && (isMemberExpression(target) || isOptionalMemberExpression(target)) && isBluetooth(target.object)) {
    edit(change.node, change.replacement, remediation[issue]);
  }
}

function analyzeFile(source: string, path: string, page: Array<Protocol>): Analysis {
  const result: Analysis = { operations: [], findings: [], edits: [] };
  if (source.length > MAX_SOURCE_SIZE) {return { ...result, findings: [finding('too_large')] };}
  let incomplete = false;
  try {
    const parts = /\.(?:html?|vue|svelte)$/i.test(path) ? htmlScripts(source).parts : [{ text: source, offset: 0, line: 1 }];
    for (const part of parts) {
      try {inspect(part, result, path, page);}
      catch {
        // A syntax error in one inline script does not prevent its siblings running.
        incomplete = true;
        recordFinding(result, finding('syntax', part.line));
      }
    }
  } catch {
    return { operations: [], findings: [finding('syntax')], edits: [] };
  }
  result.operations = [...new Set(result.operations)];
  if (incomplete || !result.operations.includes('central')) {result.edits = [];}
  return result;
}

/** Only callers that established linkage to a single browser entry may combine files. */
export function analyzePage(files: ReadonlyArray<{ text: string; path: string }>) {
  const page: Array<Protocol> = [];
  const reports = new Map(files.map(({ text, path }) => [path, analyzeFile(text, path, page)]));
  const curtain = checkCurtain(page);
  if (curtain) {
    reports.get(curtain.path)?.operations.unshift('curtain');
    for (const issue of curtain.issues) {
      const advice = finding(issue.code, issue.line);
      if (issue.error) {advice.severity = 'error';}
      else {advice.fix = 'Curtain protocol checks: not established. ' + advice.fix;}
      const report = reports.get(issue.path);
      if (report) {recordFinding(report, advice);}
    }
  }
  return reports;
}

export function analyzeSource(source: string, path: string): Analysis {
  const report = analyzePage([{ text: source, path }]).get(path);
  if (!report) {throw new Error('Missing source analysis.');}
  return report;
}
