import {
  isAwaitExpression, isBlockStatement, isCallExpression, isExpressionStatement, isFunction, isIdentifier,
  isIfStatement, isLogicalExpression, isMemberExpression,
  isOptionalMemberExpression, isReturnStatement, isThrowStatement, isUnaryExpression, isVariableDeclarator,
} from '@babel/types';
import type { CallExpression, Node, OptionalCallExpression } from '@babel/types';
import { memberName } from './grants.js';
import type { bindings } from './source-bindings.js';

export type Call = CallExpression | OptionalCallExpression;
export interface Script extends ReturnType<typeof bindings> {
  nodes: Array<Node>;
  calls: Array<Call>;
  parents: Map<Node, Node>;
  scopes: Map<Node, Node>;
  at: (node: Node) => number;
}

export function receiver(call: Call) {
  const { callee } = call;
  if (isMemberExpression(callee) || isOptionalMemberExpression(callee)) {return callee.object;}
}

/** Only follow the binding used at this call site. A name match in another scope is insufficient. */
export function implementation(script: Script, call: Call) {
  const id = script.stable(call.callee);
  const declaration = id && script.parents.get(id);
  if (isFunction(declaration)) {return declaration;}
  if (isVariableDeclarator(declaration) && isFunction(declaration.init)) {return declaration.init;}
}

export function same(script: Script, left: Node | undefined, right: Node | undefined) {
  const binding = script.stable(left);
  return !!binding && binding === script.stable(right);
}

function confirmed(script: Script, test: Node) {
  if (!isCallExpression(test)) {return false;}
  const { callee } = test;
  if (isIdentifier(callee, { name: 'confirm' })) {return !script.resolve(callee);}
  return isMemberExpression(callee) && memberName(callee) === 'confirm' && isIdentifier(callee.object)
    && ['window', 'globalThis'].includes(callee.object.name) && !script.resolve(callee.object);
}

function exits(node: Node) {
  const statement = isBlockStatement(node) ? node.body[0] : node;
  return isReturnStatement(statement) || isThrowStatement(statement);
}

/** A direct confirmation must govern this write, without crossing a callback or another statement. */
function guarded(script: Script, call: Call, previous: Map<Node, Node>) {
  let child: Node = call;
  for (let parent = script.parents.get(child); parent; parent = script.parents.get(parent)) {
    if (isLogicalExpression(parent, { operator: '&&' })) {
      return child === parent.right && confirmed(script, parent.left);
    }
    if (isIfStatement(parent)) {
      return child === parent.consequent && confirmed(script, parent.test);
    }
    if (isBlockStatement(parent)) {
      const prior = previous.get(child);
      if (prior) {
        return isIfStatement(prior) && isUnaryExpression(prior.test, { operator: '!' })
          && confirmed(script, prior.test.argument) && exits(prior.consequent);
      }
    } else if (!isAwaitExpression(parent) && !isExpressionStatement(parent) && !isReturnStatement(parent)) {
      break;
    }
    child = parent;
  }
  return false;
}

/** Check raw and bound SDK writes. The optional write session sends via its own API. */
export function inspectWrites(script: Script) {
  const direct: Array<Call> = [];
  const sessions: Array<Call> = [];
  const sdk: Array<Call> = [];
  for (const call of script.calls) {
    const method = memberName(call.callee);
    const callback = script.kind(call.callee);
    if (method === 'writeValue' || method === 'writeValueWithResponse' || method === 'writeValueWithoutResponse') {
      direct.push(call);
    } else if (callback === 'sdkWrite' || callback === 'hookWrite') {
      sdk.push(call);
    } else if (method === 'send' && script.kind(receiver(call)) === 'writeSession') {
      sessions.push(call);
    }
  }
  const previous = new Map<Node, Node>();
  if (direct.length || sdk.length) {
    for (const n of script.nodes) {
      if (!isBlockStatement(n)) {continue;}
      for (let i = 1; i < n.body.length; i++) {previous.set(n.body[i], n.body[i - 1]);}
    }
  }
  const unguarded = (call: Call) => !guarded(script, call, previous);
  return { direct, sessions, unguarded: direct.filter(unguarded), unguardedSDK: sdk.filter(unguarded) };
}
