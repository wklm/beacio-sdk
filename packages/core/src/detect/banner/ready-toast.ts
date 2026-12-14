import type { BannerOptions } from '../banner';
import { resolveStrings } from '../i18n';
import { esc, fill } from './content';

// REQ-PRD-03 AC5: once-only success toast. Set on the first load that observes the
// 'active' transition so returning users get the fast path (no banner, no toast).
const READY_SHOWN_KEY = 'beacio_ready_shown';

// ─── Success Toast ─────────────────────────────────────────────────────────

function hasReadyBeenShown(): boolean {
  try {
    return localStorage.getItem(READY_SHOWN_KEY) === '1';
  } catch {
    return false;
  }
}

function markReadyShown(): void {
  try {
    localStorage.setItem(READY_SHOWN_KEY, '1');
  } catch {
    /* noop */
  }
}

/**
 * REQ-PRD-03 AC5: the FIRST page load that observes the 'active' transition gets a
 * dismissible "beacio is ready — tap Connect" toast, exactly once. Returning users
 * (key already set) get the fast path: no toast, no banner. Returns null on the
 * second+ call so callers can treat it like the suppressed banner.
 */
export function showReadyToast(options: BannerOptions): HTMLElement | null {
  if (hasReadyBeenShown()) {return null;}
  markReadyShown();

  const operatorName = options.operatorName || document.title || window.location.hostname;
  // REQ-SDK-07: localized success-toast copy (explicit lang > navigator.language >
  // English), with `{operator}` filled by the resolved operator name.
  const t = resolveStrings({ lang: options.lang, strings: options.strings });
  const el = document.createElement('div');
  el.id = 'beacio-banner';
  el.dataset.beacioState = 'active';
  el.innerHTML = `
<style>
#bc-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647;
  max-width:420px;width:calc(100% - 32px);background:#14793a;color:#fff;border-radius:14px;
  padding:14px 16px;display:flex;align-items:center;gap:12px;
  font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text',system-ui,sans-serif;
  box-shadow:0 6px 20px rgba(0,0,0,.2);animation:bc-tu .3s ease-out}
@keyframes bc-tu{from{opacity:0;transform:translate(-50%,12px)}to{opacity:1;transform:translate(-50%,0)}}
#bc-toast svg{width:22px;height:22px;flex-shrink:0;fill:#fff}
.bc-toast-tx{flex:1;font-size:15px;font-weight:600;line-height:1.3}
#bc-toast-x{background:none;border:none;color:#fff;font-size:20px;cursor:pointer;padding:0 4px;
  line-height:1;-webkit-tap-highlight-color:transparent}
</style>
<div id="bc-toast" role="status">
  <svg viewBox="0 0 24 24"><path d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>
  <span class="bc-toast-tx">${esc(fill(t.readyToast, operatorName))}</span>
  <button id="bc-toast-x" aria-label="Dismiss">&times;</button>
</div>`;

  requestAnimationFrame(() => {
    el.querySelector('#bc-toast-x')?.addEventListener('click', () => el.remove());
  });

  document.body.append(el);
  return el;
}
