import type { BluetoothUUID as CoreBluetoothUUID, resolveUUID } from '@beacio/core';
import { createRequire } from 'node:module';
import {
  isArrayExpression, isAssignmentExpression, isAwaitExpression, isBlockStatement,
  isBooleanLiteral, isCallExpression, isEmptyStatement, isExpressionStatement,
  isIdentifier, isIfStatement, isLiteral, isMemberExpression,
  isNumericLiteral, isObjectExpression, isObjectProperty, isOptionalMemberExpression,
  isProgram, isStringLiteral, isTemplateLiteral, isVariableDeclaration, isVariableDeclarator,
} from '@babel/types';
import type { BlockStatement, CallExpression, Node, ObjectExpression, OptionalCallExpression, Program, VariableDeclarator } from '@babel/types';
import excluded from '../data/excluded-services.json' with { type: 'json' };

// Loading the tool catalog alone must not require a built SDK workspace.
const require = createRequire(import.meta.url);

type Value = Node | null | undefined;
type Calls = Array<CallExpression | OptionalCallExpression>;
type Change = { node: Node; replacement: string };

export function span(node: Node) {
  const { start, end } = node;
  if (start == null || end == null || start < 0 || end < start) {
    throw new Error('Missing source location');
  }
  return { start, end };
}

export function memberName(node: Value): string | undefined {
  if (!isMemberExpression(node) && !isOptionalMemberExpression(node)) {return;}
  if (!node.computed && isIdentifier(node.property)) {return node.property.name;}
  if (node.computed && isStringLiteral(node.property)) {return node.property.value;}
}

function object(node: Value): Map<string, Node> | undefined {
  if (!isObjectExpression(node)) {return;}
  const fields = new Map<string, Node>();
  for (const prop of node.properties) {
    if (!isObjectProperty(prop) || prop.computed) {return;}
    const k = isIdentifier(prop.key) ? prop.key.name : isStringLiteral(prop.key) ? prop.key.value : null;
    if (!k || k === '__proto__' || fields.has(k)) {return;}
    fields.set(k, prop.value);
  }
  return fields;
}

type Options = {
  grants: Map<string, Node>;
  target: ObjectExpression | BlockStatement;
  variable?: string;
};

// Only the simple local options initializer or the classic iOS assignment block
// can be patched. Reject aliases, mutations and branch merges instead of widening grants.
function localOptions(nodes: Array<Node>, name: string, call: Node): Options | undefined {
  const declarations = nodes.filter((n): n is VariableDeclarator =>
    isVariableDeclarator(n) && isIdentifier(n.id, { name }));
  if (declarations.length !== 1) {return;}
  const declaration = declarations[0];
  const target = declaration.init;
  const grants = object(target);
  if (!isObjectExpression(target) || !grants || span(target).end > span(call).start) {return;}
  const references = nodes.filter(n => isIdentifier(n, { name }));
  if (references.length === 2) {return { grants, target };}
  if (grants.size) {return;}
  for (const node of nodes) {
    if (!isIfStatement(node) || !isBlockStatement(node.consequent)
      || !isCallExpression(node.test) || !isIdentifier(node.test.callee, { name: 'userAgent_iOS' })
      || span(node).start < span(target).end || span(node).end > span(call).start) {continue;}
    const body = node.consequent.body.filter(statement => !isEmptyStatement(statement));
    if (!body.length || references.length !== body.length + 2) {return;}
    for (const statement of body) {
      if (!isExpressionStatement(statement) || !isAssignmentExpression(statement.expression, { operator: '=' })) {return;}
      const { left, right } = statement.expression;
      const key = memberName(left);
      if (!key || !['filters', 'acceptAllDevices', 'optionalServices'].includes(key) || !isMemberExpression(left) || !isIdentifier(left.object, { name }) || grants.has(key)) {return;}
      grants.set(key, right);
    }
    return { grants, target: node.consequent, variable: name };
  }
}

export function gattLiteral(node: Value, kind: 'service' | 'characteristic', sdk = false): string | undefined {
  const value = isStringLiteral(node) || isNumericLiteral(node) ? node.value
    : isTemplateLiteral(node) && !node.expressions.length ? node.quasis[0].value.cooked : undefined;
  if (value == null) {return;}
  const core = require('@beacio/core') as { BluetoothUUID: typeof CoreBluetoothUUID; resolveUUID: typeof resolveUUID };
  try {
    // The SDK accepts additional spellings. Keep Web Bluetooth on its strict registry.
    if (sdk) {
      if (typeof value === 'string' && value.length > 128) {return;}
      return core.resolveUUID(value, kind);
    }
    return kind === 'service' ? core.BluetoothUUID.getService(value) : core.BluetoothUUID.getCharacteristic(value);
  } catch {
    return;
  }
}

export function unresolvedService(node: Value) {
  return isLiteral(node) && !(isTemplateLiteral(node) && node.expressions.length) ? 'invalid_service' : 'dynamic_service';
}

function addServices(node: Value, ids: Set<string>): GrantIssue | undefined {
  if (!isArrayExpression(node)) {return 'dynamic_service';}
  for (const item of node.elements) {
    const id = gattLiteral(item, 'service');
    if (!id) {return unresolvedService(item);}
    if (excluded.includes(id)) {return 'blocked_service';}
    ids.add(id);
  }
}

function original(source: string, node: Node) {
  const { start, end } = span(node);
  return source.slice(start, end);
}

function splice(source: string, options: Options, missing: Array<string>): Change {
  const optional = options.grants.get('optionalServices');
  const node = optional ?? options.target;
  const text = original(source, node);
  const items = missing.map(id => JSON.stringify(id)).join(', ');
  if (options.variable && !optional) {
    return { node, replacement: text.slice(0, 1) + ` ${options.variable}.optionalServices = [${items}];` + text.slice(1) };
  }
  // Prepend inside delimiters to preserve trailing commas and comments.
  const insert = optional ? items : `optionalServices: [${items}]`;
  const separator = isArrayExpression(optional) && !optional.elements.length ? '' : ', ';
  return { node, replacement: text.slice(0, 1) + insert + separator + text.slice(1) };
}

export type GrantIssue = 'ambiguous' | 'invalid_options' | 'missing_grant' | 'dynamic_service' | 'invalid_service' | 'blocked_service';
export type GrantCheck = { issue?: GrantIssue; missing?: Array<string>; change?: Change };

export function usedServices(uses: Calls): { ids: Array<string>; issue?: never } | { issue: GrantIssue; ids?: never } {
  const required = new Set<string>();
  let blocked = false;
  for (const use of uses) {
    const name = use.arguments[0];
    const id = gattLiteral(name, 'service');
    if (!id) {return { issue: unresolvedService(name) };}
    if (excluded.includes(id)) {blocked = true;}
    required.add(id);
  }
  return blocked ? { issue: 'blocked_service' } : { ids: [...required] };
}

export function checkGrants(source: string, nodes: Array<Node>, choices: Calls, uses: Calls): GrantCheck {
  if (choices.length !== 1) {return { issue: 'ambiguous' };}
  const chooser = choices[0];
  const arg = chooser.arguments[0];
  const options = isIdentifier(arg) ? localOptions(nodes, arg.name, chooser)
    : isObjectExpression(arg) ? { target: arg, grants: object(arg) } : undefined;
  if (!options?.grants) {return { issue: 'ambiguous' };}
  const { grants } = options;
  const ids = new Set<string>();
  const filters = grants.get('filters');
  const acceptAll = grants.get('acceptAllDevices');
  if (acceptAll && !isBooleanLiteral(acceptAll)) {return { issue: 'ambiguous' };}
  if (!!filters === isBooleanLiteral(acceptAll, { value: true })) {return { issue: 'invalid_options' };}
  if (filters) {
    if (!isArrayExpression(filters)) {return { issue: 'ambiguous' };}
    if (!filters.elements.length) {return { issue: 'invalid_options' };}
    for (const filter of filters.elements) {
      const fields = object(filter);
      if (!fields) {return { issue: 'ambiguous' };}
      if (![...fields.keys()].some(k => ['services', 'namePrefix', 'name', 'manufacturerData', 'serviceData'].includes(k))
        || isStringLiteral(fields.get('namePrefix'), { value: '' })) {return { issue: 'invalid_options' };}
      const services = fields.get('services');
      if (isArrayExpression(services) && !services.elements.length) {return { issue: 'invalid_options' };}
      const issue = services && addServices(services, ids);
      if (issue) {return { issue };}
    }
  }
  const optional = grants.get('optionalServices');
  const optionalIssue = optional && addServices(optional, ids);
  if (optionalIssue) {return { issue: optionalIssue };}
  const services = usedServices(uses);
  if (services.issue) {return { issue: services.issue };}
  const required = services.ids.filter(id => !ids.has(id));
  if (!required.length) {return {};}
  if (required.length > 32 || !belongsToChoice(nodes, chooser, uses, options.target)) {return { issue: 'ambiguous', missing: required };}
  return {
    issue: 'missing_grant', missing: required,
    change: splice(source, { ...options, grants }, required),
  };
}

// A precise fix needs evidence that the later call uses THIS chooser's device.
// Require local const bindings in the same statement list. No textual proximity guesses.
function belongsToChoice(nodes: Array<Node>, chooser: Calls[number], uses: Calls, target: Node) {
  const bindings = new Map<Node, { name: string; scope: BlockStatement | Program }>();
  for (const scope of nodes) {
    if (!isBlockStatement(scope) && !isProgram(scope)) {continue;}
    for (const statement of scope.body) {
      if (!isVariableDeclaration(statement, { kind: 'const' })) {continue;}
      for (const { id, init } of statement.declarations) {
        if (isIdentifier(id) && isAwaitExpression(init)) {bindings.set(init.argument, { name: id.name, scope });}
      }
    }
  }
  const device = bindings.get(chooser);
  if (!device) {return false;}
  if (isIdentifier(chooser.arguments[0])) {
    const statements = device.scope.body;
    if (!statements.some(statement => isVariableDeclaration(statement)
      && statement.declarations.some(d => isIdentifier(d.id) && isIdentifier(chooser.arguments[0], { name: d.id.name })))) {return false;}
    if (isBlockStatement(target) && !statements.some(s => isIfStatement(s) && s.consequent === target)) {return false;}
  }
  for (const [node, server] of bindings) {
    if (server.scope !== device.scope || !isCallExpression(node) || !isMemberExpression(node.callee)
      || memberName(node.callee) !== 'connect' || span(node).start < span(chooser).end) {continue;}
    const gatt = node.callee.object;
    if (!isMemberExpression(gatt) || memberName(gatt) !== 'gatt' || !isIdentifier(gatt.object, { name: device.name })) {continue;}
    const scope = server.scope;
    if (uses.every(use => isMemberExpression(use.callee) && isIdentifier(use.callee.object, { name: server.name })
      && span(use).start > span(node).end && scope.body.some(statement => {
        if (isVariableDeclaration(statement)) {return statement.declarations.some(d => isAwaitExpression(d.init) && d.init.argument === use);}
        return isExpressionStatement(statement) && isAwaitExpression(statement.expression) && statement.expression.argument === use;
      }))) {return true;}
  }
  return false;
}
