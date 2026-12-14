

/**
 * The default accent must carry its text at WCAG AA (>= 4.5:1). White on
 * the old #007aff measured 4.02:1. Every colour below is read from the rendered
 * banner (its <style> rules or inline styles) and measured with the WCAG 2.x
 * luminance formula, never compared against a constant alone.
 *
 * jsdom applies only `screen` media rules in getComputedStyle, so the sheet's
 * light and dark cascades are resolved here from the rendered stylesheet:
 * matching rules ranked by specificity then source order, var() resolved through
 * the ancestors, and the prefers-color-scheme:dark block applied only for 'dark'.
 */
export const AA_TEXT = 4.5;

export function parseColour(value: string): Array<number> {
  const v = value.trim().toLowerCase();
  if (v === 'white') {return [255, 255, 255];}
  if (v === 'black') {return [0, 0, 0];}
  const hex = /^#[0-9a-f]{3}$/.test(v) ? v.replaceAll(/[0-9a-f]/g, '$&$&') : v;
  if (/^#[0-9a-f]{6}$/.test(hex)) {return [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));}
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*1\s*)?\)$/.exec(v);
  if (rgb) {return rgb.slice(1, 4).map(Number);}
  const mix = /^color-mix\(\s*in\s+srgb\s*,(.*)\)$/.exec(v);
  if (mix) {return mixSrgb(mix[1]);}
  throw new Error(`unsupported colour value ${value}`);
}

/** An opaque or translucent colour as [r, g, b, alpha]. */
export function parseRgba(value: string): Array<number> {
  const v = value.trim().toLowerCase();
  const short = /^#([0-9a-f]{4})$/.exec(v);
  const long = /^#([0-9a-f]{8})$/.exec(short ? '#' + short[1].replaceAll(/./g, '$&$&') : v);
  if (long) {return [0, 2, 4, 6].map((at, i) => Number.parseInt(long[1].slice(at, at + 2), 16) / (i === 3 ? 255 : 1));}
  const rgba = /^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/.exec(v);
  if (rgba) {return rgba.slice(1, 5).map(Number);}
  return [...parseColour(v), 1];
}

/**
 * CSS Color 5 color-mix() in srgb for opaque operands: each channel is the
 * percentage-weighted sum (a missing percentage is the rest of 100%). Channels stay
 * unrounded so contrast() measures the exact mix; hex() rounds for display.
 */
function mixSrgb(args: string): Array<number> {
  const parts: Array<string> = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '(') {depth++;}
    else if (args[i] === ')') {depth--;}
    else if (args[i] === ',' && depth === 0) {
      parts.push(args.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(args.slice(start));
  if (parts.length !== 2) {throw new Error(`unsupported color-mix(${args})`);}
  const operands = parts.map((part) => {
    const m = /^\s*(.*?)(?:\s+(\d+(?:\.\d+)?)%)?\s*$/.exec(part);
    if (m === null) {throw new Error(`invalid colour component: ${part}`);}
    return { colour: parseColour(m[1]), pct: m[2] === undefined ? undefined : Number(m[2]) };
  });
  const [a, b] = operands;
  const pa = a.pct ?? 100 - (b.pct ?? 50);
  const pb = b.pct ?? 100 - pa;
  return a.colour.map((c, i) => (c * pa + b.colour[i] * pb) / (pa + pb));
}

export function contrast(a: string, b: string): number {
  return contrastRgb(parseColour(a), parseColour(b));
}

/** WCAG 2.x contrast of two sRGB channel triples (0-255, unrounded). */
export function contrastRgb(a: Array<number>, b: Array<number>): number {
  const linear = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const luminance = ([r, g, b]: Array<number>) =>
    0.2126 * linear(r / 255) + 0.7152 * linear(g / 255) + 0.0722 * linear(b / 255);
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Canonical lowercase #rrggbb, so '#0A84FF' and 'rgb(10, 132, 255)' compare equal. */
export function hex(value: string): string {
  return '#' + parseColour(value).map((c) => Math.round(c).toString(16).padStart(2, '0')).join('');
}
