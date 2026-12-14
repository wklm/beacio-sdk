import {
  isArrayExpression, isAssignmentExpression, isAwaitExpression, isIdentifier, isMemberExpression,
  isNumericLiteral, isObjectExpression, isObjectProperty, isStringLiteral, isVariableDeclarator,
} from '@babel/types';
import type { Node } from '@babel/types';
import { guardedMovement, movement, verifiesPosition } from './curtain-behavior.js';
import { curtainModels } from './curtain-page.js';
import { memberName, span } from './grants.js';
import { inspectWrites, receiver } from './write-check.js';
import type { Call, Script } from './write-check.js';

const service = 'cba20d00-224d-11e6-9fb8-0002a5d5c51b';
const write = 'cba20002-224d-11e6-9fb8-0002a5d5c51b';
const notify = 'cba20003-224d-11e6-9fb8-0002a5d5c51b';

export const curtainGattFix = `Grant ${service}. Subscribe on ${notify} before writing with response on ${write}.`;

function uuid(script: Script, value: Node | undefined) {
  const id = script.stable(value);
  const binding = id && script.parents.get(id);
  const node = isVariableDeclarator(binding) ? binding.init : value;
  if (isStringLiteral(node)) {return node.value.toLowerCase();}
  if (isNumericLiteral(node)) {return String(node.value);}
  if (isMemberExpression(node) && script.kind(node.object) === 'SWITCHBOT_GATT') {
    const field = memberName(node);
    if (field === 'service') {return service;}
    if (field === 'write') {return write;}
    if (field === 'notify') {return notify;}
  }
}

function grantsService(script: Script, call: Call) {
  const arg = call.arguments[0];
  const id = script.stable(arg);
  const binding = id && script.parents.get(id);
  const options = isVariableDeclarator(binding) ? binding.init : arg;
  function includes(node: Node | null, key: string): boolean {
    return isObjectExpression(node) && node.properties.some(p => {
      if (!isObjectProperty(p) || p.computed || !isArrayExpression(p.value)) {return false;}
      const name = isIdentifier(p.key) ? p.key.name : isStringLiteral(p.key) ? p.key.value : undefined;
      if (name === 'filters' && key === 'optionalServices') {
        return p.value.elements.some(n => includes(n, 'services'));
      }
      return name === key && p.value.elements.some(n => !!n && uuid(script, n) === service);
    });
  }
  return !!options && includes(options, 'optionalServices');
}

/** Match a local value or one of its fields by declaration position, including shadowed names. */
function reference(script: Script, node: Node | undefined) {
  const member = isMemberExpression(node) ? memberName(node) : '';
  const id = script.stable(isMemberExpression(node) ? node.object : node);
  if (id && member !== undefined) {return span(id).start + '.' + member;}
}

function destination(script: Script, call: Call) {
  const awaited = script.parents.get(call);
  if (!isAwaitExpression(awaited)) {return;}
  const parent = script.parents.get(awaited);
  if (isVariableDeclarator(parent)) {return parent.id;}
  if (isAssignmentExpression(parent, { operator: '=' })) {return parent.left;}
}

function gatt(script: Script, writes: ReturnType<typeof inspectWrites>) {
  const services = new Map<string, Call>();
  const subscriptions = new Set<string>();
  const starts = new Set<string>();
  const writerProperties = new Set<string>();
  const destinations = [...writes.direct.map(receiver), ...writes.sessions.map(call => call.arguments[2])];
  const writers = new Set(destinations.map(node => reference(script, node)));
  const fields = new Set(destinations.map(memberName));
  const channels: Array<Call> = [];
  let grant = false;
  let primary = false;
  let characteristic: number | undefined;
  let wrong: number | undefined;
  let command = false;
  let notifications = false;
  for (const call of script.calls) {
    const method = memberName(call.callee);
    const target = receiver(call);
    if (method === 'requestDevice' && script.kind(target) === 'standard' && grantsService(script, call)) {grant = true;}
    if (method === 'getPrimaryService') {
      if (uuid(script, call.arguments[0]) === service) {primary = true;}
      const key = reference(script, destination(script, call));
      if (key) {services.set(key, call);}
    }
    if (method === 'getCharacteristic') {channels.push(call);}
    if (method !== 'startNotifications' && method !== 'addEventListener') {continue;}
    const key = reference(script, target);
    if (!key) {continue;}
    if (method === 'startNotifications') {starts.add(key);}
    if (method === 'addEventListener' && isStringLiteral(call.arguments[0], { value: 'characteristicvaluechanged' })) {
      subscriptions.add(key);
    }
  }
  // The standalone example passes a session into another function. Tie the field to its
  // local write-property check before associating the downstream write with this UUID.
  for (const n of script.nodes) {
    if (!isMemberExpression(n) || memberName(n) !== 'write'
      || !isMemberExpression(n.object) || memberName(n.object) !== 'properties') {continue;}
    const key = reference(script, n.object.object);
    if (key) {writerProperties.add(key);}
  }
  for (const call of channels) {
    const value = uuid(script, call.arguments[0]);
    if (value === write || value === notify) {characteristic ??= script.at(call);}
    const dest = destination(script, call);
    const key = reference(script, dest);
    if (!key) {continue;}
    const field = memberName(dest);
    const sends = writers.has(key) || (!!field && fields.has(field) && writerProperties.has(key));
    const receives = starts.has(key) || subscriptions.has(key);
    if (!sends && !receives) {continue;}
    const owner = reference(script, receiver(call));
    const lookup = owner && services.get(owner);
    const source = lookup ? uuid(script, lookup.arguments[0]) : undefined;
    if (lookup && source !== undefined && source !== service && (value === write || value === notify)) {
      wrong ??= script.at(lookup);
    }
    if (source !== service) {continue;}
    if (value !== undefined && ((sends && value !== write) || (receives && value !== notify))) {
      wrong ??= script.at(call);
    }
    command ||= sends && value === write;
    notifications ||= starts.has(key) && subscriptions.has(key) && value === notify;
  }
  return { grant, primary, characteristic, wrong, command, notifications, lookup: channels[0] && script.at(channels[0]) };
}

/** Keep only line numbers and facts when joining scripts. Never merge scopes or run page code. */
export function inspectProtocol(script: Script, path: string) {
  const { nodes, calls, at } = script;
  const marker = nodes.find(n => isVariableDeclarator(n) && isIdentifier(n.id, { name: 'BEACIO_CURTAIN_EXAMPLE' }));
  const declared = isVariableDeclarator(marker) ? marker.init : undefined;
  const model = nodes.find(n => isStringLiteral(n) && curtainModels.some(profile => n.value === profile));
  const otherModel = nodes.some(n => isStringLiteral(n) && /^switchbot-(?:blind|plug|color)-/.test(n.value));
  const moves = calls.filter(movement);
  const move = moves[0];
  const encoded = calls.find(call => script.kind(call.callee) === 'encodeCurtainPosition');
  const writes = inspectWrites(script);
  const shared = gatt(script, writes);
  const direct = writes.direct[0];
  const session = writes.sessions[0];
  const guarded = move && moves.length === 1 && writes.direct.length === 1 && guardedMovement(script, move, direct);
  const unguarded = writes.unguarded.filter(call => !guarded || call !== direct);
  return {
    path, ...shared,
    invalid: marker && !(isStringLiteral(declared) && curtainModels.some(id => id === declared.value)) ? at(marker) : undefined,
    model: !!model,
    motion: move ? at(move) : encoded ? at(encoded) : undefined,
    otherModel: otherModel && !model && !encoded,
    sent: direct ? at(direct) : session ? at(session) : undefined,
    withResponse: !!session || writes.direct.some(call => memberName(call.callee) === 'writeValueWithResponse'),
    unguarded: unguarded.map(at),
    unguardedSDK: writes.unguardedSDK.map(at),
    readback: !!move && moves.length === 1 && verifiesPosition(script, move),
  };
}

type Facts = ReturnType<typeof inspectProtocol>;
type Issue = {
  code: 'curtain_model' | 'curtain_gatt' | 'curtain_consent' | 'curtain_readback';
  path: string;
  line: number;
  error?: boolean;
};

/** Plugs, blinds and lights share these UUIDs. Require additional evidence for the curtain rules. */
export function checkCurtain(scripts: Array<Facts>) {
  const page = scripts.filter(f => !f.otherModel);
  const hint = page.some(f => f.model || f.motion);
  const device = page.find(f => f.characteristic) ?? page.find(f => f.lookup && (f.model || f.motion));
  const active = page.find(f => f.sent && (f.motion || f.model)) ?? page.find(f => f.sent) ?? page.find(f => f.motion);
  if (!hint || !device || !active || !page.some(f => f.primary || f.grant || f.wrong)) {return;}
  const issues: Array<Issue> = [];
  const invalid = page.find(f => f.invalid);
  if (invalid?.invalid) {issues.push({ code: 'curtain_model', path: invalid.path, line: invalid.invalid });}
  const bad = page.find(f => f.wrong);
  if (bad?.wrong) {
    issues.push({ code: 'curtain_gatt', path: bad.path, line: bad.wrong, error: true });
  } else if (!page.some(f => f.grant) || !page.some(f => f.command && f.withResponse) || !page.some(f => f.notifications)) {
    issues.push({ code: 'curtain_gatt', path: device.path, line: device.characteristic ?? device.lookup ?? 1 });
  }
  for (const script of page) {
    if (script !== active && !script.motion && !script.model) {continue;}
    const line = script.unguarded[0] ?? (!active.sent ? script.motion : undefined);
    if (line) {issues.push({ code: 'curtain_consent', path: script.path, line });}
  }
  const action = page.find(f => f.motion) ?? active;
  if (!action.readback) {issues.push({ code: 'curtain_readback', path: action.path, line: action.motion ?? action.sent ?? 1 });}
  return { path: active.path, issues };
}
