export function esc(s: string): string {
  const d = document.createElement('div');
  d.textContent = s;
  return d.innerHTML;
}

// REQ-SDK-07: substitute the resolved operator name into a localized template's
// `{operator}` token. All operator-bearing strings (the not-installed body, the
// return CTA, the clipboard hint, the ready toast) carry `{operator}` in BOTH
// language packs, so this is the single, language-independent interpolation.
// REQ-SDK-11: also substitutes the optional `{device}` token (the connected
// device's display name) where co-brand copy names it; an empty deviceName
// leaves a bare token-free string.
export function fill(template: string, operatorName: string, deviceName = ''): string {
  return template.replaceAll('{operator}', operatorName).replaceAll('{device}', deviceName);
}

/**
 * REQ-SDK-11 AC2 injection guard: an integrator logo is accepted ONLY as a URL that
 * resolves (against the page origin) to an http(s) resource. A `javascript:`,
 * `data:`, `ftp:` (or any non-http) value — the XSS vectors — is rejected and the
 * caller falls back to the default beacio chrome icon. Relative URLs (e.g. a
 * site-hosted `logo.svg`) resolve to the page's http(s) origin and are allowed.
 * Returns the resolved absolute URL string when safe, else null. Never throws.
 */
export function safeLogoUrl(raw: string | undefined): string | null {
  if (!raw || typeof raw !== 'string') {return null;}
  const base = typeof window !== 'undefined' ? window.location.href : 'https://beacio.com';
  try {
    const u = new URL(raw, base);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}
