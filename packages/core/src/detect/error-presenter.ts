/**
 * @beacio/detect#presentError — REQ-SDK-05
 *
 * A drop-in, framework-free branded ERROR presenter. The polished branded surface
 * already exists for the INSTALL prompt (banner.ts); this is its sibling for the
 * FAILURE path. A vanilla-JS site often uses raw `navigator.bluetooth`
 * across hundreds of call sites and will not rewrite them — so the worst surface,
 * a blocking, stack-leaking `window.alert()`, is converted into a non-blocking,
 * dismissible, recovery-oriented card with a ~1-line edit:
 *
 *   catch (error) { beacioDetect.presentError(error); }
 *
 * Design constraints (mirroring banner.ts):
 *  - Errors are consumed STRUCTURALLY — anything carrying a `.code` / `.message`
 *    / `.suggestion` / `.isRetriable` is understood — so a host page can hand us
 *    a BeacioError-shaped object without owning the class. The CLASSIFICATION of
 *    a raw DOMException, the code union and the retriable set come from
 *    `../error-taxonomy`, the leaf module the SDK's own `BeacioError.from` uses:
 *    one classifier, so the card and the caller's `switch` can never disagree.
 *    (Until 2026-08-12 they were hand-copied twins, justified by an
 *    "@beacio/core is an OPTIONAL peer of @beacio/detect" rule that no longer
 *    exists — there is no `packages/detect`, `./detect` is a subpath export of
 *    core, and these modules already import `../events` / `../urls`. The twins
 *    had diverged on eleven inputs by the time they were collapsed.)
 *  - The card NEVER leaks a stack trace, internal codes, WebKit jargon, or a
 *    competitor name. The friendly body comes from the per-code copy table, NOT
 *    the raw error string.
 *  - Identical errors fired in a short window are coalesced to ONE card (defends
 *    against the backgrounded alert-storm).
 *  - All user-visible strings are overridable via a copy/locale object
 *    (PresentErrorOptions.strings) — the i18n seam REQ-SDK-07 converges on; the
 *    `lang` field selects a built-in pack (German shipped), and `strings`
 *    deep-merges over it. English defaults apply when neither is supplied (no
 *    regression). The per-code copy + dismiss/retry come from the SAME shared
 *    i18n module the install banner uses (./i18n), so a localized card and a
 *    localized banner never drift.
 */

// The ONE error taxonomy: the code union, the retriable set (a retriable card
// shows a retry affordance), the classifier for raw DOMExceptions, and the
// native-message sanitiser. A leaf module by design — it pulls in neither
// BeacioError nor the SUGGESTIONS table nor the retry loop, so the zero-config
// browser-auto drop-in stays inside its gzip budget.
import { classifyThrown, RETRIABLE_CODES, sanitizeNativeMessage } from '../error-taxonomy';
import type { BeacioErrorCode } from '../error-taxonomy';
// REQ-SDK-07: the shared localized-string seam (same module the install banner
// consumes).
import { EN_STRINGS, resolveStrings } from './i18n';
import type { DeepPartial, ErrorStrings, LocaleStrings } from './i18n';
// The retry fill is the install banner's default accent (white text on it
// clears WCAG AA), read from the zero-DOM leaf both share, so the surfaces cannot
// drift and presentError never pulls in the banner code.
import { DEFAULT_ACCENT } from './accent';

// Part of `@beacio/core/detect`'s published type surface (detect/index.ts).
export type { BeacioErrorCode };

/**
 * Per-code friendly headline + body. Plain-English, recovery-oriented, no internal
 * codes, no jargon, no competitor names. This is the body shown to the user — the
 * raw error string (which may carry a stack or a competitor name) is NEVER shown.
 *
 * REQ-SDK-07: there is no local copy table. The presenter's English
 * source-of-truth and the shared i18n pack are ONE table (EN_STRINGS.error), so
 * they cannot drift; localized rendering reads the RESOLVED pack (which may be
 * German). `isCodedError` therefore anchors code membership on
 * `EN_STRINGS.error.titles` directly. Completeness needs no test: the packs are
 * typed `Record<BeacioErrorCode, string>` against the ONE union, so a new code
 * fails i18n.ts's compile before any test runs.
 */

/**
 * Options for {@link presentError}. Parity with BannerOptions where it overlaps
 * (operatorName, style), plus the retry affordance + the copy/locale seam.
 */
export interface PresentErrorOptions {
  /** Operator/app name shown in the card (e.g. "ACME AUDIO"). */
  operatorName?: string;
  /**
   * REQ-SDK-07: BCP-47 UI language (e.g. 'de'). Selects the built-in pack for the
   * per-code title/body + dismiss/retry labels; omitted ⇒ derived from
   * navigator.language, else English. A per-call `strings` (and the explicit
   * dismissText/retryText) still override the selected pack. Always wins over
   * navigator.language.
   */
  lang?: string;
  /** Retry button label override (takes precedence over strings.retry). */
  retryText?: string;
  /** Dismiss button label override (takes precedence over strings.dismiss). */
  dismissText?: string;
  /**
   * Invoked when the user taps the retry affordance (retriable errors only), so a
   * caller can re-run its connect()/operation. The card is dismissed first.
   */
  onRetry?: () => void;
  /** Extra inline styles merged onto the card container. */
  style?: Record<string, string>;
  /**
   * Copy/locale overrides for every user-visible string (REQ-SDK-07 seam),
   * deep-merged over the selected language pack by the SAME `resolveStrings`
   * the install banner uses — so the seam also covers the per-code `titles` and
   * the `generic` fallback, not just `messages`/`dismiss`/`retry`. Every field is
   * optional; an omitted field keeps the pack's value, so a caller that passes
   * nothing is byte-identical to today.
   */
  strings?: DeepPartial<ErrorStrings>;
}

const CARD_ID = 'beacio-error';
/** Coalesce window for identical errors (ms) — defends the alert-storm. */
const DEDUPE_WINDOW_MS = 1500;

/** Last rendered signature + timestamp, for identical-error debounce. */
let lastSignature: string | null = null;
let lastShownAt = 0;

/** HTML-escape (same idiom as banner.ts esc()). */
function esc(s: string): string {
  const d = document.createElement('div');
  d.textContent = s;
  return d.innerHTML;
}

/** Does an unknown value look like a BeacioError (structural, no class import)? */
function isCodedError<T>(error: T): error is T & { code: BeacioErrorCode; message?: string; suggestion?: string; isRetriable?: boolean } {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof (error as { code: string }).code === 'string' &&
    (error as { code: string }).code in EN_STRINGS.error.titles
  );
}

interface Resolved {
  /** Stable code when known (drives retriable + dedupe signature), else null. */
  code: BeacioErrorCode | null;
  title: string;
  body: string;
  isRetriable: boolean;
  /** Dedupe signature: identical inputs coalesce to one card. */
  signature: string;
}

/**
 * Normalise any input — a BeacioError-shaped object, a raw DOMException/Error, or
 * a bare string — into branded, stack-free, competitor-free card content. The raw
 * error string is shown ONLY for a bare-string input (an integrator's generateErrorMsg
 * path, where the caller passes its own already-friendly message); structured
 * errors always use the per-code copy table so no native jargon/stack leaks.
 */
function resolve(input: unknown, pack: LocaleStrings['error']): Resolved {
  // REQ-SDK-07: per-code title/body come from the RESOLVED pack — which the caller's
  // `strings` has already been deep-merged into, so a per-call override still wins.
  const titleFor = (code: BeacioErrorCode): string => pack.titles[code];
  const bodyFor = (code: BeacioErrorCode): string => pack.messages[code];

  // Bare string: the caller's own message IS the body (generateErrorMsg path) —
  // but sanitise it first (AC1/AC6) so a string carrying a stack, a native URL, or
  // a competitor name never renders verbatim. When nothing meaningful survives,
  // fall back to the branded generic body so the card is never blank.
  if (typeof input === 'string') {
    const clean = sanitizeNativeMessage(input);
    const body = clean || pack.generic.body;
    return { code: null, title: pack.generic.title, body, isRetriable: false, signature: `str:${body}` };
  }

  // Structural coded errors retain their explicit code; their string message
  // identifies condition-specific recovery even across realms. Raw errors use
  // the shared taxonomy for both code and recovery. Neither renders raw text.
  if (typeof input === 'object' && input !== null) {
    const coded = isCodedError(input) ? input : null;
    const classification = classifyThrown(coded ? coded.message : input, 'GATT_OPERATION_FAILED');
    const code = coded ? coded.code : classification.code;
    const reload = code === 'EXTENSION_NOT_ENABLED' && classification.recovery === 'reload-page';
    const copy = reload ? pack.reloadRequired : { title: titleFor(code), body: bodyFor(code) };
    return {
      code,
      ...copy,
      isRetriable: !reload && (typeof coded?.isRetriable === 'boolean' ? coded.isRetriable : RETRIABLE_CODES.has(code)),
      signature: reload ? 'recovery:reload-page' : `${coded ? 'code' : 'dom'}:${code}`,
    };
  }

  return { code: null, title: pack.generic.title, body: pack.generic.body, isRetriable: false, signature: 'generic' };
}

/**
 * Present a branded, non-blocking, dismissible error card. Replaces a blocking
 * `window.alert(error.toString() + error.stack)` with a recovery-oriented surface.
 *
 * @param errorOrMessage A BeacioError, a raw DOMException/Error, or a string.
 * @param options Operator name, copy/locale overrides, and an onRetry handler.
 * @returns The card element, or null when the error is coalesced (a card for an
 *          identical error is already on screen) so callers can no-op safely.
 */
export function presentError(errorOrMessage: unknown, options: PresentErrorOptions = {}): HTMLElement | null {
  // SSR / non-DOM guard (mirrors banner.ts dispatch guards).
  if (typeof document === 'undefined') {return null;}

  // REQ-SDK-07: resolve the localized pack ONCE (explicit lang > navigator.language
  // > English) with the caller's `strings` deep-merged on top; per-code copy +
  // dismiss/retry derive from it, with the explicit dismissText/retryText last.
  // deepMerge skips undefined override keys, so an absent `strings` is a no-op.
  const pack = resolveStrings({ lang: options.lang, strings: { error: options.strings } }).error;
  const resolved = resolve(errorOrMessage, pack);

  // AC2: coalesce identical errors fired within a short window into ONE card —
  // suppress the duplicate (and never fall back to alert). An identical card still
  // on screen also suppresses, so a burst never stacks.
  const now = Date.now();
  const existing = document.getElementById(CARD_ID);
  if (existing && lastSignature === resolved.signature && now - lastShownAt < DEDUPE_WINDOW_MS) {
    return null;
  }
  // A new error replaces any prior card (single card surface at a time).
  if (existing) {existing.remove();}
  lastSignature = resolved.signature;
  lastShownAt = now;

  const operatorName = options.operatorName;
  // Precedence: explicit dismissText/retryText > the resolved pack (which already
  // has the per-call `strings` merged over the language pack).
  const dismissLabel = options.dismissText ?? pack.dismiss;
  const retryLabel = options.retryText ?? pack.retry;
  const showRetry = resolved.isRetriable;

  const customStyle = Object.entries(options.style ?? {})
    .map(([k, v]) => `${k}:${v}`)
    .join(';');

  const card = document.createElement('div');
  card.id = CARD_ID;
  card.dataset.beacioErrorCode = resolved.code ?? 'unknown';
  // AC1: merge caller-supplied style overrides onto the card container (parity with
  // BannerOptions, whose bar banner applies options.style). Inline style wins over
  // the stylesheet default so an operator can theme the card without forking.
  if (customStyle) {card.style.cssText = customStyle;}

  // Title carries the operator name when supplied (parity with the banner), so the
  // card is branded to the host app rather than anonymous.
  const heading = operatorName ? `${operatorName} — ${resolved.title}` : resolved.title;

  // CSS notes live here, not inside the template: the <style> text is string data,
  // so a CSS comment would ship verbatim in every bundle.
  // - REQ-SDK-07: .bce-sr is a visually-hidden text label on the icon-only dismiss
  //   control. The glyph stays the only visible mark; the label surfaces in the
  //   accessibility tree + DOM text so the LOCALIZED dismiss copy is present
  //   (German when lang selects it), not just an aria-label attribute.
  // - .bce-retry fills with DEFAULT_ACCENT (#006edb): white on it is 4.94:1,
  //   WCAG AA for its 15px label. The old #007aff measured 4.02:1. The card has no
  //   dark override for it, so the same fill serves both schemes.
  // - a pressed .bce-retry darkens its fill with the inset black tint
  //   (painted under the label, 9em covers the button) instead of opacity:.85, which
  //   faded it into the card (3.85:1 light, 4.43:1 dark). White on the pressed fill
  //   is 6.19:1 in both schemes.
  card.innerHTML = `
<style>
#${CARD_ID}{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483646;
  max-width:420px;width:calc(100% - 32px);background:#fff;color:#1c1c1e;border-radius:14px;
  padding:16px 18px;display:flex;flex-direction:column;gap:10px;
  font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text',system-ui,sans-serif;
  box-shadow:0 6px 20px rgba(0,0,0,.2);animation:bce-u .3s ease-out}
@keyframes bce-u{from{opacity:0;transform:translate(-50%,12px)}to{opacity:1;transform:translate(-50%,0)}}
#${CARD_ID} *{box-sizing:border-box;margin:0;padding:0}
.bce-row{display:flex;align-items:flex-start;gap:12px}
.bce-ic{width:28px;height:28px;border-radius:8px;background:#ff3b30;flex-shrink:0;display:flex;
  align-items:center;justify-content:center}
.bce-ic svg{width:18px;height:18px;fill:#fff}
.bce-tx{flex:1;min-width:0}
.bce-tt{font-size:15px;font-weight:600;line-height:1.3}
.bce-bd{font-size:14px;line-height:1.4;color:#3a3a3c;margin-top:3px}
.bce-x{background:none;border:none;color:#8e8e93;font-size:20px;cursor:pointer;line-height:1;
  padding:0 2px;align-self:flex-start}
.bce-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;
  clip:rect(0,0,0,0);white-space:nowrap;border:0}
.bce-act{display:flex;gap:8px;justify-content:flex-end}
.bce-retry{padding:9px 16px;background:${DEFAULT_ACCENT};color:#fff;border:none;border-radius:10px;
  font-size:15px;font-weight:600;cursor:pointer}
.bce-retry:active{box-shadow:inset 0 0 0 9em #0002}
@media(prefers-color-scheme:dark){
  #${CARD_ID}{background:#1c1c1e;color:#fff}
  .bce-bd{color:#aeaeb2}
}
</style>
<div class="bce-row">
  <div class="bce-ic"><svg viewBox="0 0 24 24"><path d="M12 2 1 21h22L12 2zm0 5 7.5 13h-15L12 7zm-1 4v4h2v-4h-2zm0 6v2h2v-2h-2z"/></svg></div>
  <div class="bce-tx">
    <p class="bce-tt">${esc(heading)}</p>
    <p class="bce-bd">${esc(resolved.body)}</p>
  </div>
  <button class="bce-x" aria-label="${esc(dismissLabel)}">&times;<span class="bce-sr">${esc(dismissLabel)}</span></button>
</div>
${showRetry ? `<div class="bce-act"><button class="bce-retry" type="button">${esc(retryLabel)}</button></div>` : ''}`;

  function dismiss(): void {
    card.remove();
    // Allow an immediate, DIFFERENT error to show; only identical ones within the
    // window are coalesced, and dismissing clears the on-screen-card suppression.
    lastShownAt = 0;
  }

  // Wire listeners synchronously (jsdom click in the test fires in the same tick).
  card.querySelector<HTMLElement>('.bce-x')?.addEventListener('click', dismiss);
  // The dismiss aria-label control doubles as the required dismissible button.
  if (showRetry) {
    card.querySelector<HTMLElement>('.bce-retry')?.addEventListener('click', () => {
      dismiss();
      options.onRetry?.();
    });
  }

  document.body.append(card);
  return card;
}
