import {
  isArrayExpression, isAssignmentExpression, isAwaitExpression, isBinaryExpression,
  isBlockStatement, isBooleanLiteral, isCallExpression, isExpressionStatement, isFunction, isIdentifier,
  isIfStatement, isLogicalExpression, isMemberExpression, isNewExpression, isNumericLiteral,
  isReturnStatement, isStringLiteral, isThrowStatement, isUnaryExpression, isVariableDeclarator,
} from '@babel/types';
import type { Function, Node } from '@babel/types';
import { memberName, span } from './grants.js';
import { implementation, receiver, same } from './write-check.js';
import type { Call, Script } from './write-check.js';

function packet(node: Node | undefined, bytes: Array<number>, length = bytes.length) {
  return isArrayExpression(node) && node.elements.length === length
    && bytes.every((value, i) => isNumericLiteral(node.elements[i], { value }));
}

export function movement(call: Call) {
  return isStringLiteral(call.arguments[1], { value: 'position' }) && packet(call.arguments[2], [0x57, 0x0f, 0x45, 1, 5], 7);
}

function readOnly(call: Call) {
  const operation = call.arguments[1];
  if (isStringLiteral(operation, { value: 'info' })) {return packet(call.arguments[2], [0x57, 2]);}
  return isStringLiteral(operation, { value: 'status' }) && packet(call.arguments[2], [0x57, 0x0f, 0x46, 0x81, 1]);
}

function asserts(script: Script, call: Call) {
  const fn = implementation(script, call);
  if (!fn || fn.async || fn.generator || !isBlockStatement(fn.body)) {return false;}
  const check = fn.body.body[0];
  return isIfStatement(check) && isUnaryExpression(check.test, { operator: '!' })
    && same(script, check.test.argument, fn.params[0]) && isThrowStatement(check.consequent);
}

function checkbox(script: Script, flag: string, input: Node) {
  let authorized = false;
  for (const n of script.nodes) {
    if (!isAssignmentExpression(n) || !isMemberExpression(n.left)) {continue;}
    const field = memberName(n.left);
    if (isBooleanLiteral(n.right, { value: false })) {continue;}
    if (field === 'checked' && same(script, n.left.object, input)) {return false;}
    if (field !== flag) {continue;}
    if (n.operator !== '=' || !isMemberExpression(n.right) || memberName(n.right) !== 'checked'
      || !same(script, n.right.object, input)) {return false;}
    // The checkbox itself must trigger the grant. An unrelated assignment is insufficient.
    let parent = script.parents.get(n);
    while (parent && !isAssignmentExpression(parent)) {parent = script.parents.get(parent);}
    if (!parent || !isMemberExpression(parent.left) || memberName(parent.left) !== 'onchange'
      || !same(script, parent.left.object, input)) {return false;}
    authorized = true;
  }
  return authorized;
}

function permission(script: Script, fn: Function, node: Node) {
  if (!isExpressionStatement(node) || !isCallExpression(node.expression)) {return false;}
  const call = node.expression;
  const check = call.arguments[0];
  if (!isLogicalExpression(check, { operator: '&&' }) || !isLogicalExpression(check.right, { operator: '||' })) {return false;}
  const { left, right } = check.right;
  if (!isBinaryExpression(left, { operator: '!==' }) || !same(script, left.left, fn.params[1])
    || !isStringLiteral(left.right, { value: 'position' }) || !isLogicalExpression(right, { operator: '&&' })
    || !isMemberExpression(right.left) || !same(script, right.left.object, fn.params[0])
    || !isMemberExpression(right.right) || memberName(right.right) !== 'checked') {return false;}
  const field = memberName(right.left);
  return !!field && asserts(script, call) && checkbox(script, field, right.right.object);
}

/** Match the checked session and packet inside the synchronous Promise executor in the standalone page. */
export function guardedMovement(script: Script, move: Call, write: Call) {
  // A movement mislabelled as a query would bypass the operation guard.
  if (script.calls.some(call => call !== move && same(script, call.callee, move.callee) && !readOnly(call))) {return false;}
  const fn = implementation(script, move);
  const channel = receiver(write);
  if (!fn || !isBlockStatement(fn.body) || !isMemberExpression(channel)
    || !same(script, channel.object, fn.params[0])) {return false;}
  const bytes = write.arguments[0];
  if (!isCallExpression(bytes) || memberName(bytes.callee) !== 'from'
    || !same(script, bytes.arguments[0], fn.params[2])) {return false;}
  const executor = script.scopes.get(write);
  if (!isFunction(executor) || executor.async || executor.generator) {return false;}
  const promise = script.parents.get(executor);
  if (!isNewExpression(promise) || !isIdentifier(promise.callee, { name: 'Promise' })
    || script.resolve(promise.callee) || promise.arguments[0] !== executor) {return false;}
  const result = script.parents.get(promise);
  if (!isReturnStatement(result) || script.parents.get(result) !== fn.body) {return false;}
  return fn.body.body.some(statement => span(statement).end < span(result).start && permission(script, fn, statement));
}

function queriesStatus(script: Script, move: Call, read: Call) {
  const fn = implementation(script, read);
  if (!fn || !isBlockStatement(fn.body)) {return false;}
  const result = fn.body.body[0];
  if (!isReturnStatement(result) || !isCallExpression(result.argument)) {return false;}
  const query = result.argument;
  return same(script, query.callee, move.callee) && same(script, query.arguments[0], fn.params[0])
    && isStringLiteral(query.arguments[1], { value: 'status' }) && readOnly(query);
}

export function verifiesPosition(script: Script, move: Call) {
  const frame = move.arguments[2];
  const scope = script.scopes.get(move);
  if (!isAwaitExpression(script.parents.get(move)) || !isArrayExpression(frame) || !scope) {return false;}
  const target = frame.elements[6];
  if (!isIdentifier(target)) {return false;}
  const readings = new Set<Node>();
  for (const n of script.nodes) {
    if (isVariableDeclarator(n) && isAwaitExpression(n.init) && isCallExpression(n.init.argument)) {
      const read = n.init.argument;
      if (span(read).start > span(move).end && script.scopes.get(read) === scope
        && same(script, read.arguments[0], move.arguments[0]) && queriesStatus(script, move, read)) {
        readings.add(n.id);
      }
    }
    if (!isIfStatement(n) || script.scopes.get(n) !== scope || !isReturnStatement(n.consequent)
      || !isLogicalExpression(n.test, { operator: '&&' })) {continue;}
    const { left, right } = n.test;
    if (!isUnaryExpression(left, { operator: '!' }) || !isMemberExpression(left.argument)
      || memberName(left.argument) !== 'motion' || !isBinaryExpression(right, { operator: '===' })
      || !isMemberExpression(right.left) || memberName(right.left) !== 'position') {continue;}
    const state = script.stable(left.argument.object);
    if (state && readings.has(state) && state === script.stable(right.left.object) && same(script, right.right, target)) {
      return true;
    }
  }
  return false;
}
