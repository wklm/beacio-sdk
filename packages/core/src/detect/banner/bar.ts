import type { BannerOptions } from '../banner';
import { resolveStrings } from '../i18n';
// The default accent lives in a zero-DOM leaf the error presenter shares.
import { DEFAULT_ACCENT } from '../accent';
import { resolveOnboardingUrl, redirectToOnboarding } from './navigation';
import { safeLogoUrl, esc } from './content';
import { dismissShort } from '../install-state';

// ─── Lightweight Banner ────────────────────────────────────────────────────

export function showBarBanner(options: BannerOptions): HTMLElement {
  const { position = 'bottom', style = {}, operatorName } = options;
  // REQ-SDK-07: resolve the localized pack for the bar copy.
  const t = resolveStrings({ lang: options.lang, strings: options.strings });
  const text = t.barText;
  const buttonText = t.buttonText;
  const onboardingUrl = resolveOnboardingUrl(options);
  // REQ-SDK-11: the same co-brand theme as the sheet — accent (default beacio
  // blue #006edb, white text at WCAG AA) + URL-validated integrator logo (else the
  // default beacio glyph).
  const accent = options.accentColor ?? DEFAULT_ACCENT;
  const logoUrl = safeLogoUrl(options.brandLogoUrl);

  const el = document.createElement('div');
  el.id = 'beacio-banner';

  const posStyle =
    position === 'top'
      ? 'top:0;border-bottom:1px solid #e5e7eb;'
      : 'bottom:0;border-top:1px solid #e5e7eb;';

  const customStyle = Object.entries(style)
    .map(([k, v]) => `${k}:${v}`)
    .join(';');

  el.innerHTML = `
    <div style="position:fixed;${posStyle}left:0;right:0;z-index:2147483646;
      background:#fff;padding:16px;
      display:flex;align-items:center;gap:12px;font-family:system-ui,-apple-system,sans-serif;
      box-shadow:0 ${position === 'top' ? '2px' : '-2px'} 10px rgba(0,0,0,0.1);${customStyle}">
      ${
        logoUrl
          ? `<img src="${esc(logoUrl)}" alt="" aria-hidden="true" width="24" height="24" style="object-fit:contain;flex-shrink:0">`
          : `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
        <circle cx="12" cy="12" r="10" fill="${esc(accent)}"/>
        <path d="M12 7a1 1 0 0 1 1 1v4a1 1 0 0 1-2 0V8a1 1 0 0 1 1-1zm0 8a1 1 0 1 1 0 2 1 1 0 0 1 0-2z" fill="white"/>
      </svg>`
      }
      <div style="flex:1">
        <div style="font-size:14px;font-weight:600;color:#1f2937">${esc(t.barTitle)}</div>
        <div style="font-size:12px;color:#6b7280;margin-top:2px">${esc(text)}</div>
      </div>
      <button id="beacio-banner-install"
         style="background:${esc(accent)};color:white;padding:8px 16px;border-radius:8px;
         border:none;font-size:14px;font-weight:500;white-space:nowrap;cursor:pointer">
        ${esc(buttonText)}</button>
      <button id="beacio-banner-close"
              style="background:none;border:none;color:#9ca3af;font-size:20px;
              cursor:pointer;padding:4px;line-height:1"
              aria-label="Close">&times;</button>
    </div>`;

  el.querySelector('#beacio-banner-install')?.addEventListener('click', () => {
    redirectToOnboarding(onboardingUrl, operatorName);
  });
  // REQ-PRD-08 (AC1): the bar's × is an incidental close → SOFT (1-day) dismissal,
  // matching the sheet's "Not now"; the lightweight bar has no explicit
  // "Don't show again" opt-out, so it never triggers the long window.
  el.querySelector('#beacio-banner-close')?.addEventListener('click', () => {
    el.remove();
    dismissShort();
  });

  document.body.append(el);
  return el;
}
