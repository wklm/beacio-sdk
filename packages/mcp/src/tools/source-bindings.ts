import {
  getBindingIdentifiers, isArrayPattern, isAssignmentExpression, isAwaitExpression, isCallExpression,
  isCatchClause, isClassDeclaration, isClassExpression, isForOfStatement, isFunction,
  isFunctionDeclaration, isIdentifier, isImportDeclaration, isImportSpecifier, isMemberExpression,
  isNewExpression, isObjectPattern, isObjectProperty, isOptionalCallExpression,
  isOptionalMemberExpression, isScopable, isStringLiteral, isTSAsExpression, isTSNonNullExpression,
  isVariableDeclaration, isVariableDeclarator,
} from '@babel/types';
import type { CallExpression, Identifier, Node, OptionalCallExpression } from '@babel/types';
import { memberName } from './grants.js';

export function isBluetooth(node: Node) {
  return (isMemberExpression(node) || isOptionalMemberExpression(node))
    && memberName(node) === 'bluetooth' && isIdentifier(node.object, { name: 'navigator' });
}

type Kind = 'navigator' | 'window' | 'standard' | 'vendor' | 'ios' | 'backgroundSync' | 'peripheral'
  | 'Beacio' | 'sdk' | 'useConnection' | 'useBluetooth' | 'useScan' | 'bluetoothHook' | 'scanHook'
  | 'sdkDevice' | 'sdkRead' | 'sdkWrite' | 'connectionHook' | 'useCharacteristic' | 'characteristicHook'
  | 'hookRead' | 'hookWrite'
  | 'useBackgroundSync' | 'backgroundHook' | 'requestBackgroundConnection'
  | 'registerCharacteristicNotifications' | 'registerBeaconScanning'
  | 'useBeacio' | 'provider' | 'start' | 'requestLEScan' | 'requestDevice' | 'getDevices' | 'device'
  | 'createWriteSession' | 'writeSession' | 'encodeCurtainPosition' | 'SWITCHBOT_GATT'
  | 'devices' | 'sdkDevices' | 'remembered' | 'sdkRemembered' | 'rememberedGatt';

function listEntry(owner?: Kind) {
  if (owner === 'devices') {return 'remembered';}
  if (owner === 'sdkDevices') {return 'sdkRemembered';}
}

function property(owner: Kind | undefined, name: string | undefined): Kind | undefined {
  if (owner === 'remembered' && name === 'gatt') {return 'rememberedGatt';}
  if (owner === 'sdkRemembered' && name === 'raw') {return 'remembered';}
  if (owner === 'sdkDevice' && name === 'raw') {return 'device';}
  if (owner === 'connectionHook' && name === 'device') {return 'sdkDevice';}
  if (owner === 'sdkDevice' || owner === 'sdkRemembered') {
    if (name === 'write' || name === 'writeWithoutResponse' || name === 'writeAuto'
      || name === 'writeLarge' || name === 'writeFragmented') {return 'sdkWrite';}
    if (name === 'read' || name === 'subscribe' || name === 'subscribeAsync'
      || name === 'notifications' || name === 'onCharacteristicOverflow') {return 'sdkRead';}
  }
  if (owner === 'characteristicHook') {
    if (name === 'write' || name === 'writeWithoutResponse') {return 'hookWrite';}
    if (name === 'read' || name === 'subscribe') {return 'hookRead';}
  }
  if (owner === 'navigator' && name === 'bluetooth') {return 'standard';}
  if (owner === 'window' && name === 'navigator') {return 'navigator';}
  if (owner === 'navigator' && name === 'beacio') {return 'vendor';}
  if (owner === 'window' && name === 'beacioIOS') {return 'ios';}
  // The standard facade shadows peripheral. Only backgroundSync is shared.
  if (owner === 'standard' && name === 'backgroundSync') {return name;}
  if (owner === 'ios' || owner === 'vendor' || owner === 'sdk' || owner === 'bluetoothHook') {
    if (name === 'backgroundSync' || name === 'peripheral') {return name;}
  }
  if (owner === 'provider' || owner === 'bluetoothHook') {
    if (name === 'requestDevice' || name === 'getDevices') {return name;}
    if (owner === 'provider') {
      if (name === 'core') {return 'sdk';}
      if (name === 'requestLEScan') {return name;}
    } else if (name === 'ble') {return 'sdk';}
  }
  if (owner === 'scanHook' && name === 'start') {return 'start';}
  if (owner === 'backgroundHook' && (name === 'requestBackgroundConnection'
    || name === 'registerCharacteristicNotifications' || name === 'registerBeaconScanning')) {return name;}
}

interface Scope {
  outer?: Scope;
  names: Map<string, Identifier>;
}

/** Resolve local bindings before classifying operations so parameters and block locals mask outer aliases. */
function lexicalBindings(nodes: Array<Node>, parents: Map<Node, Node>) {
  const scopes = new Map<Node, Scope>();
  function declare(scope: Scope, node: Node) {
    for (const id of Object.values(getBindingIdentifiers(node))) {scope.names.set(id.name, id);}
  }
  for (const node of nodes) {
    const parent = parents.get(node);
    const outer = parent && scopes.get(parent);
    const scope = !outer || isScopable(node) ? { outer, names: new Map<string, Identifier>() } : outer;
    scopes.set(node, scope);
    if (outer && (isFunctionDeclaration(node) || isClassDeclaration(node)) && node.id) {declare(outer, node.id);}
    if (isFunction(node) || isClassExpression(node) || isCatchClause(node) || isImportDeclaration(node)) {
      declare(scope, node);
    }
    if (isVariableDeclaration(node)) {
      if (node.kind === 'var') {
        let target = parent;
        while (target && !isFunction(target) && target.type !== 'Program') {target = parents.get(target);}
        declare((target && scopes.get(target)) ?? scope, node);
      } else {declare(scope, node);}
    }
  }
  return (id: Identifier) => {
    for (let scope = scopes.get(id); scope; scope = scope.outer) {
      const match = scope.names.get(id.name);
      if (match) {return match;}
    }
  };
}

/** Follow actual imports, hook results and granted device handles. A package name alone is insufficient. */
export function bindings(nodes: Array<Node>, parents: Map<Node, Node>) {
  const resolve = lexicalBindings(nodes, parents);
  const known = new Map<Identifier, Kind>();
  const producers = new Map<Identifier, CallExpression | OptionalCallExpression>();
  const changed = new Set<Identifier>();
  for (const n of nodes) {
    if (isAssignmentExpression(n)) {
      for (const id of Object.values(getBindingIdentifiers(n))) {
        const original = resolve(id);
        if (original) {changed.add(original);}
      }
    }
    if (!isImportDeclaration(n) || n.importKind === 'type') {continue;}
    for (const spec of n.specifiers) {
      if (!isImportSpecifier(spec) || spec.importKind === 'type' || !isIdentifier(spec.imported)) {continue;}
      const name = spec.imported.name;
      if (n.source.value === '@beacio/core' && name === 'Beacio') {known.set(spec.local, name);}
      if (n.source.value === '@beacio/core/devices'
        && (name === 'createWriteSession' || name === 'encodeCurtainPosition' || name === 'SWITCHBOT_GATT')) {
        known.set(spec.local, name);
      }
      if (n.source.value === '@beacio/react' && (name === 'useConnection' || name === 'useCharacteristic' || name === 'useBluetooth'
        || name === 'useBeacio' || name === 'useScan' || name === 'useBackgroundSync')) {
        known.set(spec.local, name);
      }
    }
  }
  function kind(node: Node | null | undefined): Kind | undefined {
    if (isIdentifier(node)) {
      const id = resolve(node);
      if (id) {return changed.has(id) ? undefined : known.get(id);}
      if (node.name === 'navigator') {return 'navigator';}
      if (node.name === 'window' || node.name === 'globalThis') {return 'window';}
    }
    if (isTSAsExpression(node) || isTSNonNullExpression(node)) {return kind(node.expression);}
    if (isMemberExpression(node) || isOptionalMemberExpression(node)) {
      const owner = kind(node.object);
      const entry = listEntry(owner);
      if (entry && node.computed && !isStringLiteral(node.property)) {return entry;}
      return property(owner, memberName(node));
    }
    if (isNewExpression(node) && kind(node.callee) === 'Beacio') {return 'sdk';}
    if (isCallExpression(node) || isOptionalCallExpression(node)) {
      if ((isMemberExpression(node.callee) || isOptionalMemberExpression(node.callee))
        && memberName(node.callee) === 'find') {
        const predicate = node.arguments[0];
        if (isFunction(predicate) || isIdentifier(predicate) || isMemberExpression(predicate)) {
          return listEntry(kind(node.callee.object));
        }
        return;
      }
      const hook = kind(node.callee);
      if (hook === 'useConnection') {return 'connectionHook';}
      if (hook === 'useCharacteristic') {return 'characteristicHook';}
      if (hook === 'createWriteSession') {return 'writeSession';}
      if (hook === 'useBeacio') {return 'provider';}
      if (hook === 'useBluetooth') {return 'bluetoothHook';}
      if (hook === 'useScan') {return 'scanHook';}
      if (hook === 'useBackgroundSync') {return 'backgroundHook';}
    }
    if (!isAwaitExpression(node)) {return;}
    const call = node.argument;
    if (!isCallExpression(call) && !isOptionalCallExpression(call)) {return;}
    const method = kind(call.callee);
    if (method === 'requestDevice') {return 'sdkDevice';}
    if (method === 'getDevices') {return 'sdkDevices';}
    if (!isMemberExpression(call.callee) && !isOptionalMemberExpression(call.callee)) {return;}
    const owner = kind(call.callee.object);
    if (owner !== 'standard' && owner !== 'sdk' && owner !== 'vendor') {return;}
    if (memberName(call.callee) === 'requestDevice') {return owner === 'sdk' ? 'sdkDevice' : 'device';}
    if (memberName(call.callee) === 'getDevices') {return owner === 'sdk' ? 'sdkDevices' : 'devices';}
  }
  // Keep the actual call that produced each stable value. Two SDK devices or
  // hooks in the same scope may have entirely different service grants.
  function producer(node: Node | null | undefined): CallExpression | OptionalCallExpression | undefined {
    if (isIdentifier(node)) {
      const id = stable(node);
      return id && producers.get(id);
    }
    if (isTSAsExpression(node) || isTSNonNullExpression(node)) {return producer(node.expression);}
    if (isAwaitExpression(node)) {return producer(node.argument);}
    if (isMemberExpression(node) || isOptionalMemberExpression(node)) {return producer(node.object);}
    if (isCallExpression(node) || isOptionalCallExpression(node)) {return node;}
  }
  for (const n of nodes) {
    if (isForOfStatement(n) && isVariableDeclaration(n.left)) {
      const entry = listEntry(kind(n.right));
      const id = n.left.declarations[0].id;
      if (entry && isIdentifier(id)) {known.set(id, entry);}
    }
    if (!isVariableDeclarator(n)) {continue;}
    const value = kind(n.init);
    if (!value) {continue;}
    const source = producer(n.init);
    const record = (id: Identifier, type: Kind) => {
      known.set(id, type);
      if (source) {producers.set(id, source);}
    };
    if (isIdentifier(n.id)) {record(n.id, value);}
    const entry = listEntry(value);
    if (isArrayPattern(n.id) && entry) {
      for (const element of n.id.elements) {
        if (isIdentifier(element)) {record(element, entry);}
      }
    }
    if (isObjectPattern(n.id)) {
      for (const prop of n.id.properties) {
        if (!isObjectProperty(prop) || prop.computed || !isIdentifier(prop.value)) {continue;}
        const key = isIdentifier(prop.key) ? prop.key.name : isStringLiteral(prop.key) ? prop.key.value : undefined;
        const target = property(value, key);
        if (target) {record(prop.value, target);}
      }
    }
  }
  function stable(node: Node | null | undefined) {
    if (!isIdentifier(node)) {return;}
    const id = resolve(node);
    if (id && !changed.has(id)) {return id;}
  }
  return { kind, stable, resolve, producer };
}
