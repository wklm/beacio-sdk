

export type Scheme = 'light' | 'dark';

interface SheetDecl {
  selector: string;
  style: CSSStyleDeclaration;
  order: number;
}

export function specificity(selector: string): number {
  // :where(...) contributes nothing, whatever it contains.
  selector = selector.replaceAll(/:where\((?:[^()]|\([^()]*\))*\)/g, '');
  const ids = (selector.match(/#[\w-]+/g) || []).length;
  const classes = (selector.match(/\.[\w-]+|\[[^\]]*\]|:(?!not\b|is\b|where\b|:)[\w-]+/g) || []).length;
  const types = (selector.replaceAll(/#[\w-]+|\.[\w-]+|\[[^\]]*\]|::?[\w-]+/g, ' ').match(/(^|[\s>+~(])[a-z][\w-]*/gi) || [])
    .length;
  return ids * 10_000 + classes * 100 + types;
}

/** The banner <style>'s rules in source order; the dark media block only for 'dark'. */
export function sheetRules(scheme: Scheme): Array<SheetDecl> {
  const sheet = (document.querySelector('#beacio-banner style') as HTMLStyleElement).sheet;
  if (sheet === null) {throw new Error('banner stylesheet is missing');}
  return styleRules([sheet], scheme);
}

/** The rules of `sheets` in source order; the dark media block only for 'dark'. */
export function styleRules(sheets: Array<CSSStyleSheet>, scheme: Scheme): Array<SheetDecl> {
  const out: Array<SheetDecl> = [];
  const visit = (rules: CSSRuleList) => {
    for (const rule of Array.from(rules)) {
      const media = (rule as CSSMediaRule).media;
      if (media) {
        if (scheme === 'dark' && /prefers-color-scheme\s*:\s*dark/.test(media.mediaText)) {
          visit((rule as CSSMediaRule).cssRules);
        }
      } else if ((rule as CSSStyleRule).selectorText) {
        const r = rule as CSSStyleRule;
        for (const selector of r.selectorText.split(',')) {
          out.push({ selector: selector.trim(), style: r.style, order: out.length });
        }
      }
    }
  };
  for (const sheet of sheets) {visit(sheet.cssRules);}
  return out;
}

/** The winning declared value of `props` (aliases, e.g. background + background-color) on `el`. */
export function cascaded(el: Element, props: Array<string>, scheme: Scheme): string | undefined {
  const inline = props.map((p) => (el as HTMLElement).style?.getPropertyValue(p)).find(Boolean);
  if (inline) {return inline;}
  let best: { rank: number; order: number; value: string } | undefined;
  for (const d of sheetRules(scheme)) {
    const value = props.map((p) => d.style.getPropertyValue(p)).find(Boolean);
    if (!value || !el.matches(d.selector)) {continue;}
    const rank = specificity(d.selector);
    if (!best || rank > best.rank || (rank === best.rank && d.order > best.order)) {
      best = { rank, order: d.order, value };
    }
  }
  return best?.value.trim();
}

/** Resolved value: inherited for color + custom properties, var() substituted. */
export function resolved(el: Element, prop: string, scheme: Scheme): string {
  const props = prop === 'background' ? ['background', 'background-color'] : [prop];
  const inherits = prop === 'color' || prop.startsWith('--');
  let value: string | undefined;
  for (let n: Element | null = el; n; n = inherits ? n.parentElement : null) {
    value = cascaded(n, props, scheme);
    if (value) {break;}
  }
  if (!value) {throw new Error(`no ${prop} declared for ${el.tagName}#${el.id}.${el.className}`);}
  return value.replaceAll(/var\(\s*(--[\w-]+)\s*\)/g, (_, name: string) => resolved(el, name, scheme));
}

/**
 * The declarations of `style`, property to value, in order. jsdom 31 indexes a
 * box-shadow declaration as its Level 4 longhands (box-shadow-color, -offset, -blur,
 * -spread, -position); they fold back into the box-shadow they came from. A longhand
 * declared on its own (box-shadow then serialises empty) keeps its own name, so a
 * caller's allow-list still rejects it.
 */
export function declarations(style: CSSStyleDeclaration): Map<string, string> {
  const out = new Map<string, string>();
  for (let i = 0; i < style.length; i++) {
    const prop = style[i];
    const name = prop.startsWith('box-shadow-') && style.getPropertyValue('box-shadow') ? 'box-shadow' : prop;
    out.set(name, style.getPropertyValue(name));
  }
  return out;
}

/**
 * A full-cover inset tint, `inset 0 0 0 <spread> <colour>`, in either order the
 * box-shadow grammar allows: as written, or as jsdom 31 serialises it
 * (`<colour> 0px 0px 0px <spread> inset`). Undefined for any other shadow.
 */
export function insetTint(shadow: string): { spread: number; unit: 'px' | 'em'; colour: string } | undefined {
  const lengths = String.raw`0(?:px)?\s+0(?:px)?\s+0(?:px)?\s+(?<spread>\d+(?:\.\d+)?)(?<unit>px|em)`;
  const v = shadow.trim();
  const g = (
    new RegExp(String.raw`^inset\s+${lengths}\s+(?<colour>.+)$`).exec(v) ??
    new RegExp(String.raw`^(?<colour>.+?)\s+${lengths}\s+inset$`).exec(v)
  )?.groups;
  return g && { spread: Number(g.spread), unit: g.unit === 'em' ? 'em' : 'px', colour: g.colour };
}

/** The nearest declared, painted background at or above `el`: the surface its text sits on. */
export function surfaceBehind(el: Element, scheme: Scheme): { node: Element; colour: string } {
  for (let n: Element | null = el; n; n = n.parentElement) {
    const own = cascaded(n, ['background', 'background-color'], scheme);
    if (own && !/^(none|transparent)$/i.test(own)) {return { node: n, colour: resolved(n, 'background', scheme) };}
  }
  throw new Error(`no background declared at or above ${el.tagName}#${el.id}`);
}
