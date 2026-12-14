import {
  isArrayExpression, isIdentifier, isNewExpression, isObjectExpression, isObjectProperty, isStringLiteral,
  isTSAsExpression, isTSNonNullExpression, isTSSatisfiesExpression, isVariableDeclaration, isVariableDeclarator,
} from '@babel/types';
import type { Node } from '@babel/types';
import excluded from '../data/excluded-services.json' with { type: 'json' };
import { gattLiteral, memberName, unresolvedService } from './grants.js';
import { receiver } from './write-check.js';
import type { Call, Script } from './write-check.js';

type Value = Node | null | undefined;
type Issue = {
  code: 'blocked_service' | 'blocked_characteristic' | 'dynamic_service' | 'invalid_service' | 'ambiguous';
  line: number;
  ids?: Array<string>;
};

function unwrap(value: Value): Value {
  while (isTSAsExpression(value) || isTSNonNullExpression(value) || isTSSatisfiesExpression(value)) {value = value.expression;}
  return value;
}

function literal(script: Script, node: Value): Value {
  const value = unwrap(node);
  const id = script.stable(value);
  const decl = id && script.parents.get(id);
  if (isVariableDeclarator(decl) && decl.id === id && isVariableDeclaration(script.parents.get(decl), { kind: 'const' })) {
    return unwrap(decl.init);
  }
  return value;
}

function key(prop: Node) {
  if (!isObjectProperty(prop)) {return;}
  if (!prop.computed && isIdentifier(prop.key)) {return prop.key.name;}
  if (isStringLiteral(prop.key)) {return prop.key.value;}
}

/** Check all explicit exclusions independently of whether grant inference succeeds.
 * A dynamic sibling or another chooser cannot make an excluded UUID usable. */
export function inspectGattAccess(script: Script, report: (issue: Issue) => void) {
  let blocked = false;
  let blockedCharacteristic = false;
  const grants = new Map<Call, Set<string>>();
  // Reusing the same options or service array in several event handlers
  // must not multiply diagnostics or work by the size of that array.
  const seen = new Map<Node, Set<string>>();
  function visited(node: Node, sdk: boolean, role: 'options' | 'filters' | 'filter' | 'services' | 'defaults') {
    const tag = sdk ? 'sdk.' + role : role;
    const uses = seen.get(node) ?? new Set<string>();
    if (uses.has(tag)) {return true;}
    seen.set(node, uses.add(tag));
    return false;
  }
  function check(value: Value, kind: 'service' | 'characteristic', sdk: boolean) {
    const id = gattLiteral(literal(script, value), kind, sdk);
    if (value && id && excluded.includes(id)) {
      blocked ||= kind === 'service';
      blockedCharacteristic ||= kind === 'characteristic';
      report({ code: kind === 'service' ? 'blocked_service' : 'blocked_characteristic', line: script.at(value) });
    }
    return id;
  }
  function list(value: Value, sdk: boolean, grants?: Set<string>) {
    const entries = literal(script, value);
    if (!isArrayExpression(entries) || visited(entries, sdk, 'services')) {return;}
    for (const entry of entries.elements) {
      const id = check(entry, 'service', sdk);
      if (entries === value && id) {grants?.add(id);}
    }
  }
  function options(value: Value, sdk: boolean) {
    const ids = new Set<string>();
    const object = literal(script, value);
    if (!isObjectExpression(object) || visited(object, sdk, 'options')) {return ids;}
    // Only credit inline, unambiguous options. A registry, alias or spread
    // may contribute other grants and needs review if a service is missing.
    const keys = object.properties.map(key);
    const trusted = value === object && !keys.includes(undefined) && new Set(keys).size === keys.length;
    for (const prop of object.properties) {
      if (!isObjectProperty(prop)) {continue;}
      const name = key(prop);
      if (name === 'optionalServices') {list(prop.value, sdk, trusted ? ids : undefined);}
      if (name !== 'filters' && name !== 'exclusionFilters') {continue;}
      const filters = literal(script, prop.value);
      if (!isArrayExpression(filters) || visited(filters, sdk, 'filters')) {continue;}
      for (const item of filters.elements) {
        const filter = literal(script, item);
        if (!isObjectExpression(filter) || visited(filter, sdk, 'filter')) {continue;}
        const fields = filter.properties.map(key);
        const direct = trusted && name === 'filters' && filters === prop.value && filter === item
          && !fields.includes(undefined) && new Set(fields).size === fields.length;
        for (const field of filter.properties) {
          if (isObjectProperty(field) && key(field) === 'services') {list(field.value, sdk, direct ? ids : undefined);}
        }
      }
    }
    return ids;
  }
  const operations: Array<{ call: Call; hook: boolean }> = [];
  const instances = new Set<Node>();
  const registrations: Array<Call> = [];
  for (const call of script.calls) {
    const method = memberName(call.callee);
    const owner = script.kind(receiver(call));
    const handler = script.kind(call.callee);
    if (method === 'requestDevice' && (owner === 'standard' || owner === 'vendor')) {options(call.arguments[0], false);}
    if (handler === 'useConnection' || handler === 'requestDevice' || (owner === 'sdk' && method === 'requestDevice')) {
      grants.set(call, options(call.arguments[0], true));
    }
    if (owner === 'sdk' && method === 'requestDevice') {
      const instance = literal(script, receiver(call));
      if (instance) {instances.add(instance);}
    }
    if (owner === 'sdk' && method === 'registerServices') {registrations.push(call);}
    if (method === 'getPrimaryService' || method === 'getPrimaryServices') {check(call.arguments[0], 'service', false);}
    if (method === 'getCharacteristic' || method === 'getCharacteristics') {check(call.arguments[0], 'characteristic', false);}
    if (handler === 'sdkRead' || handler === 'sdkWrite') {operations.push({ call, hook: false });}
    if (handler === 'hookRead' || handler === 'hookWrite') {operations.push({ call, hook: true });}
  }
  // An instance can contribute additional services at runtime. Check explicit
  // exclusions on that same instance without inferring registration timing.
  for (const instance of instances) {
    if (!isNewExpression(instance)) {continue;}
    const config = literal(script, instance.arguments[0]);
    if (!isObjectExpression(config) || visited(config, true, 'defaults')) {continue;}
    for (const prop of config.properties) {
      if (isObjectProperty(prop) && key(prop) === 'defaultOptionalServices') {list(prop.value, true);}
    }
  }
  for (const call of registrations) {
    const instance = literal(script, receiver(call));
    if (instance && instances.has(instance)) {list(call.arguments[0], true);}
  }
  // React captures the service and characteristic at hook creation. Core
  // receives them on each operation. Follow only the device that owns the call.
  for (const { call, hook } of operations) {
    const source = script.producer(call.callee);
    const chooser = hook ? script.producer(source?.arguments[0]) : source;
    const service = hook ? source?.arguments[1] : call.arguments[0];
    const characteristic = hook ? source?.arguments[2] : call.arguments[1];
    const id = check(service, 'service', true);
    check(characteristic, 'characteristic', true);
    if (!id) {
      report({ code: unresolvedService(service), line: script.at(call) });
    } else if (!excluded.includes(id) && !(chooser && grants.get(chooser)?.has(id))) {
      report({ code: 'ambiguous', line: script.at(call), ids: [id] });
    }
  }
  return { blocked, excluded: blocked || blockedCharacteristic, sdk: operations.length > 0 };
}
