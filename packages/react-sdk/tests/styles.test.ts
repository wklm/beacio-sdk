import type { MockedClass } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { InstallationWizard } from '../src/components/InstallationWizard';
import { ExtensionDetector } from '../src/core/ExtensionDetector';
import { renderSettled } from './helpers/settle';

vi.mock('../src/core/ExtensionDetector');

// AIDEV-NOTE: styles.css is a public export (`@beacio/react/styles.css`) that
// integrator apps import into their own pages, so every rule must stay scoped to
// beacio's own [data-beacio-*] elements. A universal selector here restyles the
// integrator's whole page (a `*` reduced-motion rule once froze every
// animation and transition on the host page). Reduce Motion is honoured per SDK
// element instead, so the block must name every SDK rule that moves.

interface StyleRule {
  selectors: Array<string>;
  declarations: Array<{ property: string; value: string }>;
  atRules: Array<string>;
  index: number;
}

function parseStyleRules(css: string): Array<StyleRule> {
  const source = css.replaceAll(/\/\*[\s\S]*?\*\//g, '');
  const rules: Array<StyleRule> = [];
  const walk = (start: number, atRules: Array<string>): number => {
    let position = start;
    let prelude = '';
    while (position < source.length) {
      const char = source[position];
      if (char === '}') {return position + 1;}
      if (char !== '{') {
        prelude += char;
        position += 1;
        continue;
      }
      const header = prelude.trim();
      prelude = '';
      if (header.startsWith('@keyframes')) {
        position = skipBlock(source, position);
      } else if (header.startsWith('@')) {
        position = walk(position + 1, [...atRules, header]);
      } else {
        const end = source.indexOf('}', position);
        rules.push({
          selectors: header.split(',').map((selector) => selector.trim()),
          declarations: source
            .slice(position + 1, end)
            .split(';')
            .map((declaration) => declaration.trim())
            .filter((declaration) => declaration.length > 0)
            .map((declaration) => {
              const colon = declaration.indexOf(':');
              return {
                property: declaration.slice(0, colon).trim(),
                value: declaration.slice(colon + 1).trim(),
              };
            }),
          atRules,
          index: rules.length,
        });
        position = end + 1;
      }
    }
    return position;
  };
  walk(0, []);
  return rules;
}

function skipBlock(source: string, open: number): number {
  let depth = 0;
  for (let position = open; position < source.length; position += 1) {
    if (source[position] === '{') {depth += 1;}
    if (source[position] === '}') {depth -= 1;}
    if (depth === 0) {return position + 1;}
  }
  return source.length;
}

const REDUCED_MOTION = '@media (prefers-reduced-motion: reduce)';
const MOTION_PROPERTIES = new Set(['animation', 'animation-name', 'transition', 'transition-property']);

function isReducedMotion(rule: StyleRule): boolean {
  return rule.atRules.includes(REDUCED_MOTION);
}

function scopeViolations(rules: Array<StyleRule>): Array<string> {
  return rules.flatMap((rule) =>
    rule.selectors.filter((selector) => {
      if (selector.startsWith('[data-beacio-')) {return false;}
      // The shared --beacio-* tokens must stay on :root so integrators can override them.
      return !(
        selector === ':root' &&
        rule.declarations.every((declaration) => declaration.property.startsWith('--beacio-'))
      );
    }),
  );
}

function neutralises(rule: StyleRule, selector: string, property: string): boolean {
  return (
    isReducedMotion(rule) &&
    rule.selectors.includes(selector) &&
    rule.declarations.some(
      (declaration) =>
        declaration.property === property && /^none(\s*!important)?$/.test(declaration.value),
    )
  );
}

function unneutralisedMotion(rules: Array<StyleRule>): Array<string> {
  return rules
    .filter((rule) => !isReducedMotion(rule))
    .flatMap((rule) =>
      rule.declarations.flatMap((declaration) => {
        const isMotion = MOTION_PROPERTIES.has(declaration.property);
        const isTransformOnInteraction = declaration.property === 'transform';
        if (!isMotion && !isTransformOnInteraction) {return [];}
        const property = declaration.property.split('-')[0];
        return rule.selectors
          .filter((selector) => isMotion || /:(active|hover)\b/.test(selector))
          .filter(
            (selector) =>
              !rules.some(
                (candidate) =>
                  neutralises(candidate, selector, property) && candidate.index > rule.index,
              ),
          )
          .map((selector) => `${selector} { ${property} }`);
      }),
    );
}

// WCAG 2.x AA for normal-size text. Every SDK label is 12-14px, so none
// qualifies for the 3:1 large-text threshold.
const AA_TEXT = 4.5;

type Tokens = Record<string, string>;
type Pair = { label: string; text: string; fill: string };

// The contrast checks resolve var() against the plain :root block only, so a
// colour token declared anywhere else (e.g. a dark-scheme block) would escape them.
const isPlainRoot = (rule: StyleRule) => rule.atRules.length === 0 && rule.selectors.join() === ':root';
const colourDeclarations = (rules: Array<StyleRule>) =>
  rules.flatMap((rule) => rule.declarations).filter(({ property }) => property.startsWith('--beacio-color-'));
const colourTokens = (rules: Array<StyleRule>): Tokens =>
  Object.fromEntries(colourDeclarations(rules.filter(isPlainRoot)).map(({ property, value }) => [property, value]));

// [red, green, blue, alpha]: none and transparent paint nothing, no alpha means opaque, an unreadable value throws.
function parseColour(value: string, tokens: Tokens): Array<number> {
  if (/^var\(--[\w-]+\)$/.test(value)) {
    if (!(value.slice(4, -1) in tokens)) {throw new Error(`unknown colour token ${value}`);}
    return parseColour(tokens[value.slice(4, -1)], tokens);
  }
  if (value === 'transparent' || value === 'none') {return [0, 0, 0, 0];}
  const hex = /^#[0-9a-f]{3}$/i.test(value) ? value.replaceAll(/[0-9a-f]/gi, '$&$&') : value;
  if (/^#[0-9a-f]{6}$/i.test(hex)) {return [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).concat(1);}
  const channels = /^rgba?\([\d.,\s]+\)$/.test(value) ? value.split(/[(),]/).slice(1, -1) : [];
  const finite = channels.every((channel) => channel.trim() !== '' && Number.isFinite(Number(channel)));
  if (finite && [3, 4].includes(channels.length)) {return [...channels.map(Number), 1].slice(0, 4);}
  throw new Error(`unsupported colour value ${value}`);
}

// WCAG 2.x contrast of the text over its fill, with the fill composited over the page background.
function contrast(text: string, fill: string, tokens: Tokens): number {
  // Painted as an 8-bit premultiplied pixel, as WebKit does: the alpha rounded to a
  // byte, each channel times that alpha rounded to a byte, then the blend rounded.
  const over = ([r, g, b, a]: Array<number>, under: Array<number>) => {
    const alpha = Math.round(a * 255) / 255;
    return [r, g, b].map((c, i) => Math.round(Math.round(c * alpha) + under[i] * (1 - alpha)));
  };
  const linear = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const luminance = ([r, g, b]: Array<number>) =>
    0.2126 * linear(r / 255) + 0.7152 * linear(g / 255) + 0.0722 * linear(b / 255);
  const background = over(parseColour(fill, tokens), parseColour('var(--beacio-color-bg)', tokens));
  const [light, dark] = [over(parseColour(text, tokens), background), background].map(luminance).sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const failing = (pairs: Array<Pair>, tokens: Tokens) =>
  pairs
    .map(({ label, text, fill }) => ({ label, ratio: contrast(text, fill, tokens) }))
    .flatMap(({ label, ratio }) => (ratio >= AA_TEXT ? [] : [`${label} ${ratio.toFixed(2)}:1`]));

// Every value the rules declare for the properties; a colour set only in an @media block still paints.
const declared = (rules: Array<StyleRule>, properties: Array<string>) =>
  rules.flatMap((rule) => rule.declarations.filter((d) => properties.includes(d.property)).map((d) => d.value));

// Each fill of every selector `paints` matches, under each text colour of the rules `textOf` names for it.
const pairs = (rules: Array<StyleRule>, paints: RegExp, textOf: (rule: StyleRule, selector: string) => Array<StyleRule>) =>
  rules.flatMap((rule) =>
    rule.selectors
      .filter((selector) => paints.test(selector))
      .flatMap((label) =>
        declared([rule], ['background', 'background-color']).flatMap((fill) =>
          declared(textOf(rule, label), ['color']).map((text): Pair => ({ label, text, fill })),
        ),
      ),
  );

// A rule that paints both its text and its fill must keep that pair legible (/^/ keeps every selector).
const textOnFillPairs = (rules: Array<StyleRule>) => pairs(rules, /^/, (rule) => [rule]);

// A :hover rule repaints only the fill, so pair it with its base rule's text colour.
const hoverPairs = (rules: Array<StyleRule>) =>
  pairs(rules, /:hover$/, (_, hover) => rules.filter((base) => base.selectors.includes(hover.replace(/:hover$/, ''))));

// The device status text sits on the page and on every fill the device button takes.
function deviceStatusPairs(rules: Array<StyleRule>): Array<Pair> {
  const status = rules.filter((rule) => rule.selectors.includes('[data-beacio-device-status]'));
  const colours = declared(status, ['color']);
  if (colours.length === 0) {throw new Error('[data-beacio-device-status] sets no color');}
  const onPage = colours.map((text) => ({ label: 'var(--beacio-color-bg)', text, fill: 'var(--beacio-color-bg)' }));
  return [...onPage, ...pairs(rules, /\[data-beacio-device-button\](:hover)?$/, () => status)];
}

const stylesheet = readFileSync(join(__dirname, '..', 'src', 'styles.css'), 'utf8');
const rules = parseStyleRules(stylesheet);

// A rule for an attribute no component renders never matches anything; it is dead weight
// shipped to every integrator page. The boundary keeps -device from matching -device-list.
const componentsDir = join(__dirname, '..', 'src', 'components');
const componentSources = readdirSync(componentsDir)
  .filter((file) => file.endsWith('.tsx'))
  .map((file) => readFileSync(join(componentsDir, file), 'utf8'));

function unrenderedAttributes(rules: Array<StyleRule>, sources: Array<string>): Array<string> {
  const named = new Set(
    rules
      .flatMap((rule) => rule.selectors)
      .flatMap((selector) => [...selector.matchAll(/\[(data-beacio-[\w-]+)/g)].map((match) => match[1])),
  );
  return [...named]
    .filter((attribute) => !sources.some((source) => new RegExp(`${attribute}(?![\\w-])`).test(source)))
    .sort();
}

// A colour token nothing reads changes nothing when an integrator overrides it; it only ships a dead
// declaration. A commented-out var() reads nothing, and the boundary keeps a read of
// --beacio-color-primary-hover from counting for --beacio-color-primary.
function unreadColourTokens(css: string, sources: Array<string>): Array<string> {
  const readers = [css.replaceAll(/\/\*[\s\S]*?\*\//g, ''), ...sources];
  return colourDeclarations(parseStyleRules(css))
    .map(({ property }) => property)
    .filter((token) => !readers.some((reader) => new RegExp(`var\\(\\s*${token}\\s*[,)]`).test(reader)))
    .sort();
}

// An inline style beats any normal stylesheet declaration, so a rule setting a property the
// element's inline style already sets never applies, in any interaction state.
function transitionedProperties(value: string): Array<string> {
  return value.split(',').map((transition) => transition.trim().split(/\s+/)[0]);
}

// One querySelectorAll per selector, not matches() on every element per selector, at a fraction of the
// cost. It finds the same elements for selectors that start at a [data-beacio-*] element inside root, which the scope
// test requires; jsdom's element-rooted querySelectorAll misses a match whose leftmost part is outside root.
function inlineOverridden(rules: Array<StyleRule>, root: HTMLElement): Array<string> {
  const overridden = rules.flatMap((rule) =>
    rule.selectors.flatMap((selector) => {
      const matched = Array.from(
        root.querySelectorAll<HTMLElement>(selector.replaceAll(/:(hover|active|focus-visible)\b/g, '')),
      );
      return rule.declarations
        .filter((declaration) => !/!important$/.test(declaration.value))
        .filter((declaration) =>
          matched.some((element) => {
            const pinned = (property: string) => element.style.getPropertyValue(property) !== '';
            if (declaration.property === 'transition') {return transitionedProperties(declaration.value).every(pinned);}
            return pinned(declaration.property);
          }),
        )
        .map((declaration) => `${selector} { ${declaration.property} }`);
    }),
  );
  return [...new Set(overridden)];
}

async function renderedWizard(): Promise<HTMLElement> {
  (ExtensionDetector as MockedClass<typeof ExtensionDetector>).mockImplementation(
    function () { return ({
        detect: vi.fn(),
        detectInstallState: vi.fn().mockResolvedValue('not-installed'),
        getInstallState: vi.fn().mockReturnValue('not-installed'),
      }) as unknown as ExtensionDetector; },
  );
  // Settle the mocked detectInstallState() inside act(), not against waitFor's clock.
  const { container } = await renderSettled(React.createElement(InstallationWizard));
  expect(container.querySelector('[data-beacio-wizard-dismiss]')).not.toBeNull();
  return container;
}

describe('styles.css', () => {
  it('parses every rule, including rules nested in @media', () => {
    expect(rules.length).toBeGreaterThan(50);
    expect(rules.some((rule) => rule.atRules.includes('@media (max-width: 480px)'))).toBe(true);
  });

  it('scopes every selector to beacio elements so it never styles the integrator page', () => {
    expect(scopeViolations(rules)).toEqual([]);
  });

  it('flags an unscoped selector even inside an @media block', () => {
    const probe = parseStyleRules('@media (max-width: 480px) { [data-beacio-x] { color: red; } button { color: red; } }');
    expect(scopeViolations(probe)).toEqual(['button']);
  });

  it('turns off every SDK animation, transition and pressed-state transform under Reduce Motion', () => {
    expect(unneutralisedMotion(rules)).toEqual([]);
  });
});

describe('styles.css colour contrast (WCAG AA, 4.5:1)', () => {
  it('measures contrast with the WCAG relative-luminance formula', () => {
    const whitePage = { '--beacio-color-bg': '#ffffff' };
    expect(contrast('#000000', '#ffffff', whitePage)).toBeCloseTo(21, 2);
    expect(contrast('#ffffff', '#006edb', whitePage)).toBeCloseTo(4.94, 2);
    expect(contrast('#ffffff', '#007aff', whitePage)).toBeLessThan(AA_TEXT);
    // 8% green over white, as the connected device row paints it: an 8-bit premultiplied #effbf2
    // Blending at the exact 8% would read 2.0804:1.
    expect(contrast('#34c759', 'rgba(52, 199, 89, 0.08)', whitePage)).toBeCloseTo(2.0879, 4);
  });

  it('declares colour tokens only in the :root block the contrast checks read', () => {
    expect(colourDeclarations(rules.filter((rule) => !isPlainRoot(rule)))).toEqual([]);
  });

  // The control: each check must flag its own low-contrast pair in this probe stylesheet.
  const probe = parseStyleRules(
    ':root { --beacio-color-bg: #ffffff; --beacio-color-p: #007aff; } [data-beacio-device-status] { color: #34c759; }' +
      '[data-beacio-x] { background: var(--beacio-color-p); color: #fff; }' +
      '[data-beacio-x]:hover { background: #8e8e93; }',
  );
  it.each([
    ['text on every fill its rule paints', textOnFillPairs, '[data-beacio-x] 4.02:1'],
    ['text on every :hover fill', hoverPairs, '[data-beacio-x]:hover 3.26:1'],
    ['device status on the page and every device-row fill', deviceStatusPairs, 'var(--beacio-color-bg) 2.22:1'],
  ])('keeps the %s legible', (_check, pairsOf, probed) => {
    expect(failing(pairsOf(probe), colourTokens(probe))).toEqual([probed]);
    expect(pairsOf(rules).length).toBeGreaterThanOrEqual(2);
    expect(failing(pairsOf(rules), colourTokens(rules))).toEqual([]);
  });

  it('rejects a 2.20:1 pair in space-separated rgb() rather than passing it unmeasured', () => {
    const css = parseStyleRules(':root { --beacio-color-bg: #fff; } a { background: rgb(255 149 0); color: #fff; }');
    expect(() => failing(textOnFillPairs(css), colourTokens(css))).toThrow('unsupported colour value rgb(255 149 0)');
  });
});

describe('styles.css carries no dead rules', () => {
  it('styles only data-beacio attributes some component renders', () => {
    const probe = parseStyleRules(
      '[data-beacio-device] { color: red; } [data-beacio-device-lis] { color: red; } [data-beacio-not-rendered] { color: red; }',
    );
    expect(unrenderedAttributes(probe, componentSources)).toEqual(['data-beacio-device-lis', 'data-beacio-not-rendered']);
    expect(unrenderedAttributes(rules, componentSources)).toEqual([]);
  });

  it('declares only colour tokens the stylesheet or a component reads', () => {
    const probe =
      ':root { --beacio-color-a: #000; --beacio-color-a-hover: #111; --beacio-color-b: #222;' +
      ' --beacio-color-commented: #333; --beacio-color-in-component: #444; }' +
      '[data-beacio-x] { color: var(--beacio-color-a); background: var( --beacio-color-b , #fff); }' +
      '/* [data-beacio-x] { color: var(--beacio-color-commented); } */';
    const component = "<div style={{ color: 'var(--beacio-color-in-component)' }} />";
    expect(unreadColourTokens(probe, [component])).toEqual(['--beacio-color-a-hover', '--beacio-color-commented']);
    expect(unreadColourTokens(stylesheet, componentSources)).toEqual([]);
  });

  it('sets no wizard property the wizard inline style already sets', async () => {
    const wizard = await renderedWizard();
    const probe = parseStyleRules(
      '[data-beacio-wizard-dismiss] { color: red; outline: none; } [data-beacio-wizard-dismiss]:hover { color: red; }',
    );
    expect(inlineOverridden(probe, wizard)).toEqual([
      '[data-beacio-wizard-dismiss] { color }',
      '[data-beacio-wizard-dismiss]:hover { color }',
    ]);
    expect(inlineOverridden(rules, wizard)).toEqual([]);
  });
});
