import { createHash } from 'node:crypto';
import type { Target } from './guidance-files.js';

export function digest(data: string) {
  return createHash('sha256').update(data).digest('hex');
}

export class GuidanceError extends Error {
  constructor(readonly code: 'edited_guidance' | 'invalid_guidance' | 'stale_review' | 'review_required', message: string) {
    super(message);
  }
}

const end = '<!-- beacio:end -->';
const legacyBegin = '<!-- beacio BLE guidance -->';
const legacyEnd = '<!-- end beacio BLE guidance -->';
// Only the unmodified, previously generated bodies can migrate without --force.
// Old markers did not record file ownership or separator length.
const legacyBodies = new Set([
  'bd4430e55ffbd7475131526e58aeac70360782a2ed9cf978ca5793964f109075',
  '59c89904c6f532273054fd05f00a2007800f02657bfb673afd2e5388c11bf47f',
  'f3c94dd6d37175ff425c12eb516d56e368da3fb9226f908a479afab3474e5cb1',
  '56ad7eb79ef2d3c953a44e6e6f6594f4ff27b6728667fd5a6c21db993b4767c1',
  '36531aa8a4f8e4c3f11c476ed40ddcc6c87648c32cb2e6e4bd4917543adc6d62',
  '06b8f3e9860c5c06992ca962ad94d1bf22710e99834a64dedc535d21b20ed475',
]);

function invalid(path: string, line: number): never {
  throw new GuidanceError('invalid_guidance', path + ' line ' + line + ' has unmatched or ambiguous beacio markers. Repair them manually.');
}

function findBlock({ original, path }: Target) {
  let first: { start: number; line: number; body: number; legacy: boolean } | undefined;
  let last: { start: number; line: number; after: number } | undefined;
  let start = 0;
  for (const [index, raw] of original.split('\n').entries()) {
    const line = index + 1;
    const after = Math.min(start + raw.length + 1, original.length);
    const text = raw.replace(/\r$/, '');
    if (text === legacyBegin || /^<!-- beacio:begin v=[0-9]+\.[0-9]+\.[0-9]+(?:[-+][\w.+-]+)? -->$/.test(text)) {
      if (first) {return invalid(path, line);}
      first = { start, line, body: after, legacy: text === legacyBegin };
    } else if (text === end || text === legacyEnd) {
      if (!first || last || first.legacy !== (text === legacyEnd)) {return invalid(path, line);}
      last = { start, line, after };
    } else if (/<!--\s*(?:beacio:(?:begin|end)\b|(?:end )?beacio BLE guidance)/.test(text)) {
      return invalid(path, line);
    } else if (text.includes('<!-- beacio:meta') && (!first || first.body !== start || first.legacy)) {
      return invalid(path, line);
    }
    start = after;
  }
  if (!first) {return;}
  if (!last) {return invalid(path, first.line);}
  return { first, last };
}

function checksum(created: boolean, gap: number, body: string) {
  return digest(JSON.stringify([created, gap, body]));
}

function inspect(file: Target, force: boolean, newline: string) {
  const block = findBlock(file);
  if (!block) {return;}
  const { first, last } = block;
  const inner = file.original.slice(first.body, last.start).replaceAll('\r\n', '\n');
  const meta = /^<!-- beacio:meta created=([01]) gap=([012]) sha256=([a-f0-9]{64}) -->\n/.exec(inner);
  const created = meta?.[1] === '1';
  const gap = Number(meta?.[2] ?? 0);
  const separator = newline.repeat(gap);
  const hasGap = file.original.slice(0, first.start).endsWith(separator);
  const intact = first.legacy ? legacyBodies.has(digest(inner))
    : meta && hasGap && checksum(created, gap, inner.slice(meta[0].length)) === meta[3];
  if (!intact && !force) {
    throw new GuidanceError('edited_guidance', file.path + ' line ' + first.line + ' contains edited beacio guidance. Review locally. Use --force to preview replacing or removing the edited block.');
  }
  return {
    created: !!intact && created, gap: hasGap ? gap : 0,
    start: first.start - (hasGap ? separator.length : 0), end: last.after,
    firstLine: first.line, lastLine: last.line,
  };
}

function managed(version: string, text: string, newline: string, created: boolean, gap: number) {
  const hash = checksum(created, gap, text);
  const metadata = '<!-- beacio:meta created=' + Number(created) + ' gap=' + gap + ' sha256=' + hash + ' -->';
  const block = '<!-- beacio:begin v=' + version + ' -->\n' + metadata + '\n' + text + end + '\n';
  return newline.repeat(gap) + block.replaceAll('\n', newline);
}

export function planRegion(file: Target, version: string, body: string, remove: boolean, force: boolean) {
  const source = file.original;
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  const block = inspect(file, force, newline);
  const gap = block?.gap ?? (!source ? 0 : source.endsWith('\n') ? 1 : 2);
  const created = block?.created ?? !file.exists;
  const start = block?.start ?? source.length;
  const end = block?.end ?? source.length;
  const addition = remove ? '' : managed(version, body, newline, created, gap);
  const updated = source.slice(0, start) + addition + source.slice(end);
  const action = source === updated ? remove ? 'absent' : 'current'
    : remove ? created && !updated && !file.alias ? 'delete' : 'remove'
    : block ? 'replace' : 'append';
  const range = block ? { start, end, firstLine: block.firstLine, lastLine: block.lastLine } : undefined;
  return { updated, action, addition, range };
}
