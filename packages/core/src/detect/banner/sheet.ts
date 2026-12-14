// REQ-SDK-07: the shared localized-string seam. Every visible token routes
// through a resolved LocaleStrings pack (explicit `lang` > navigator.language >
// English), so a German-speaking user sees German at the make-or-break moment. The
// built-in `en` pack reproduces today's copy byte-for-byte, so a caller that
// passes no lang/strings is unchanged.
import type { BannerState, BannerOptions } from '../banner';
import { resolveOnboardingUrl } from './navigation';
import { resolveStrings } from '../i18n';
// The default accent lives in a zero-DOM leaf the error presenter shares.
import { DEFAULT_ACCENT } from '../accent';
import { safeLogoUrl, esc, fill } from './content';
import {
  buildOpenInSafariUrl,
  getReturnContext,
  saveReturnContext,
} from '../install-state';
import { mountSheet } from './sheet-lifecycle';

/**
 * Per-state index sets into the canonical SETUP_STEPS order. installed-inactive →
 * enable toggle + Bluetooth prompt + return (indices 2,4,5); denied → the
 * every-website grant + Bluetooth prompt + return (indices 3,4,5). Keyed by
 * index (not label text) so localization cannot change which steps show.
 *
 * REQ-SDK-17: 'private-browsing' shows NO steps — the only action is "open this
 * page in a normal tab" (no Settings walkthrough), so the sheet renders just the
 * distinct hint with an empty step strip. 'home-screen-web-app' is the
 * same shape — the only action is "open this page in Safari", and no amount of
 * Settings walkthrough makes an extension load inside a web app.
 */
const STATE_STEP_INDICES: Record<
  Exclude<BannerState, 'active' | 'not-installed'>,
  ReadonlyArray<number>
> = {
  'installed-inactive': [2, 4, 5],
  denied: [3, 4, 5],
  'private-browsing': [],
  'home-screen-web-app': [],
};

// The beacio default accent (DEFAULT_ACCENT, ../accent) is shared by the sheet
// and the bar so their defaults cannot drift. The sheet treats a resolved accent
// equal to it as unthemed, so an omitted accentColor and a JavaScript null behave alike.
export function showBottomSheet(options: BannerOptions): HTMLElement {
  const {
    operatorName = document.title || window.location.hostname,
    dismissDays = 14,
    state = 'not-installed',
  } = options;
  const onboardingUrl = resolveOnboardingUrl(options);
  // REQ-SDK-07: resolve the localized pack ONCE (explicit lang > navigator.language
  // > English), then deep-merge any partial `strings` override.
  const t = resolveStrings({ lang: options.lang, strings: options.strings });
  const buttonText = t.buttonText;
  // 'active' never reaches here (showInstallBanner routes it to the toast); the
  // remaining states each carry their own lead copy + only-the-relevant steps.
  const sheetState = (state === 'active' ? 'not-installed' : state);
  const { title } = t.states[sheetState];
  // REQ-SDK-11: a top-level `body` override wins over the resolved pack body so a
  // co-brand caller can pass device-specific lead copy; else use the pack's state
  // body with {operator}/{device} interpolated.
  const body = options.body ?? t.states[sheetState].body;
  const setupUrl = options.setupUrl ?? onboardingUrl;

  // REQ-SDK-11 (tier-2 co-brand): resolve the optional theme. The accent is routed
  // through a `--bc-accent` CSS variable defaulting to the beacio blue (#006edb,
  // white text at WCAG AA), so every accent rule below reads var(--bc-accent).
  // Only when the resolved accent is the default (accentColor omitted or null), the
  // dark sheet moves the accent-coloured text links to #0a84ff; with an
  // integrator accent, those same links (details summary and link, still-stuck and
  // return links) take color-mix(accent 40%, #fff): every channel >= 153, so
  // >= 5.9:1 on #1c1c1e for any accent; fills carrying white text
  // keep the raw accent. That dark rule inlines the accent instead of var(): an
  // engine without color-mix() (Safari < 16.2) then drops it at parse time and
  // keeps the raw accent, where a var() value would fail at computed-value time
  // and inherit the host page colour.
  // An integrator logo is URL-validated (no raw SVG) and, when
  // safe, swaps the inline beacio chrome <svg> for an <img>. `themed` is true
  // for any co-brand signal and gates the always-on trust surfaces (the VISIBLE
  // privacy line, replacing the collapsed privacy <details>, + the "not
  // affiliated with the device maker" microcopy).
  const accent = options.accentColor ?? DEFAULT_ACCENT;
  const logoUrl = safeLogoUrl(options.brandLogoUrl);
  const deviceName = options.deviceName ?? '';
  const themed = Boolean(options.accentColor || logoUrl || options.deviceName);
  const privacyBody = options.privacyBody ?? t.privacyBody;

  // installed-inactive → just the enable toggle; denied → just the every-website grant;
  // not-installed → the full first-run walkthrough (AC6: show the SPECIFIC step,
  // do not restart). The Bluetooth-prompt + return steps stay so the user is
  // never surprised by the first-scan permission and always has a next action.
  // REQ-SDK-07: filter by INDEX into the canonical order (language-independent),
  // and render the RESOLVED pack's step copy (German labels/why when lang='de').
  const steps =
    sheetState === 'not-installed'
      ? t.steps
      : STATE_STEP_INDICES[sheetState].map((i) => t.steps[i]);

  const stepsHtml = steps
    .map(
      (s) =>
        `<li class="bc-step"><span class="bc-step-l">${esc(s.label)}</span><span class="bc-step-w">${esc(s.why)}</span></li>`,
    )
    .join('');

  // The PRIMARY CTA is per-state, as an exhaustive switch (a future BannerState
  // cannot silently inherit the install button): 'not-installed' opens the install
  // flow; the Home Screen web app gets the x-safari- escape hatch INSTEAD of
  // an install CTA — the app may well be installed already, and re-installing it
  // is exactly the loop this state exists to break. The remaining states carry
  // their next action in the step strip above, so they add no button here.
  const ctaHtml = ((): string => {
    switch (sheetState) {
      case 'not-installed':
        return `<button class="bc-btn" id="bc-install">${esc(buttonText)}</button>`;
      case 'home-screen-web-app': {
        // The address is ALWAYS visible, not just linked: x-safari- can silently
        // no-op inside a web app, and re-typing the URL in Safari is the recovery
        // that always works. buildOpenInSafariUrl returns the '' sentinel for a
        // non-http(s) page (file:/blob:/about: — unreachable from initBeacio, which
        // only routes here inside a real, always-https web app, but reachable via
        // the PUBLIC showInstallBanner({ state: 'home-screen-web-app' }) API). On
        // that sentinel the anchor is OMITTED rather than emitted with href="": an
        // empty href is a SAME-DOCUMENT link, so the sheet's only primary action
        // would silently RELOAD the page — exactly the loop this state exists to
        // break. The visible address is then the entire recovery.
        //
        // That address is a single unbreakable token under the default
        // `overflow-wrap: normal`, and #bc-s declares only overflow-y (so overflow-x
        // computes to auto): the `#bc-open-safari-fallback` rule in the <style> block
        // below therefore carries overflow-wrap/word-break, or a realistic integrator URL
        // scrolls the sheet sideways off a narrow viewport and the recovery is
        // unreadable. That rule ships WITHOUT an explanatory CSS comment on purpose —
        // comments inside this template literal are shipped bytes (TypeScript comments
        // like this one are not), and the browser-auto gzip tripwire rejects comment
        // bytes in the build.
        const pageUrl = window.location.href;
        const openInSafariUrl = buildOpenInSafariUrl(pageUrl);
        const openInSafariCta =
          openInSafariUrl === ''
            ? ''
            : `<a class="bc-btn" id="bc-open-safari" href="${esc(openInSafariUrl)}">${esc(t.openInSafari)}</a>`;
        return (
          openInSafariCta +
          `<p class="bc-cb" id="bc-open-safari-fallback">${esc(t.openInSafariFallback)} ${esc(pageUrl)}</p>`
        );
      }
      case 'installed-inactive':
      case 'denied':
      case 'private-browsing':
        return '';
    }
  })();

  // The /setup ROUND-TRIP affordances — the #bc-return link, the
  // "link also copied" hint, and the clipboard write behind them — belong to every
  // state whose recovery comes BACK to this page (leave for Settings, return here).
  // 'home-screen-web-app' is the one state whose recovery LEAVES: its sheet prints
  // the page address and asks the user to copy it into Safari. Rendering the footer
  // there would (1) put a SECOND, different address beside that instruction (the
  // return link is link.beacio.com/return?url=…, not the page), and (2) — because
  // getReturnContext() falls back to the current href before anything is saved —
  // present a "Return to <operator>" link that merely RELOADS the broken web app,
  // i.e. the loop this state exists to break. An exhaustive switch, not a
  // `!==` test, so a future BannerState has to decide which kind of recovery it is.
  const roundTrip = ((): boolean => {
    switch (sheetState) {
      case 'home-screen-web-app':
        return false;
      case 'not-installed':
      case 'installed-inactive':
      case 'denied':
      case 'private-browsing':
        return true;
    }
  })();

  const returnHtml = roundTrip
    ? `<a class="bc-stuck bc-ret" id="bc-return" href="${esc(getReturnContext().returnLink)}">${esc(
        fill(t.returnCta, operatorName),
      )}</a><p class="bc-cb" id="bc-cb"></p>`
    : '';

  const overlay = document.createElement('div');
  overlay.id = 'beacio-banner';
  overlay.dataset.beacioState = sheetState;
  // CSS notes live here, not inside the template: the <style> text is string data,
  // so a CSS comment would ship verbatim in every bundle and land in the localized
  // DOM (bundle-size-budget.test.ts rejects comment bytes in the build).
  // - REQ-SDK-11: the integrator accent is exposed as a single CSS custom property on
  //   the sheet root (#bc-s{--bc-accent}); accent rules read var(--bc-accent), bar
  //   the dark text tint. When unthemed the value is the beacio default accent.
  // - REQ-PRD-08: the explicit long opt-out (.bc-dont on #bc-dont-show) is visually
  //   quieter than the soft dismiss (#bc-dismiss) above it — smaller, less padding —
  //   so the soft dismiss stays the default gesture and the long opt-out is a
  //   deliberate secondary choice.
  
  // - a pressed .bc-btn darkens its fill with an inset black tint, painted
  //   above the background and under the label, instead of fading the whole button
  //   into the sheet. Pressing never lowers the label contrast: white on #006edb
  //   goes 4.94:1 -> 6.19:1. The 9em spread exceeds half the button height, so the
  //   tint covers the whole (radius-clipped) padding box.
  // - .bc-reload is an outline button (accent label, no fill), and on the
  //   white sheet any tint behind the label lowers its contrast. Pressed, it fills
  //   instead: the same 9em inset shadow paints the label colour as the fill and the
  //   label takes the sheet colour, so the pair swaps and the contrast is exactly the
  //   resting one for any accent (light: white on #006edb 4.94:1; dark: #1c1c1e on
  //   #0a84ff 4.66:1). The old opacity:.7 measured 2.98:1 / 2.91:1.
  
  overlay.innerHTML = `
<style>
#bc-s{--bc-accent:${esc(accent)}}
#beacio-overlay{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:flex-end;
  justify-content:center;background:rgba(0,0,0,.4);font-family:-apple-system,BlinkMacSystemFont,
  'SF Pro Text',system-ui,sans-serif;-webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px);
  animation:bc-fi .25s ease-out}
@keyframes bc-fi{from{opacity:0}to{opacity:1}}
@keyframes bc-su{from{transform:translateY(100%)}to{transform:translateY(0)}}
#bc-s{background:#fff;border-radius:16px 16px 0 0;padding:12px 20px 28px;max-width:420px;
  width:100%;animation:bc-su .3s ease-out;max-height:90vh;overflow-y:auto;
  -webkit-overflow-scrolling:touch}
[id=bc-s] *{box-sizing:border-box;margin:0;padding:0}
.bc-h{width:36px;height:5px;border-radius:3px;background:#d1d1d6;margin:0 auto 10px}
.bc-hdr{display:flex;align-items:center;gap:10px;margin-bottom:8px}
.bc-ic{width:36px;height:36px;border-radius:9px;background:var(--bc-accent);display:flex;
  align-items:center;justify-content:center;flex-shrink:0;overflow:hidden}
.bc-ic svg{width:20px;height:20px;fill:#fff}
.bc-ic img{width:100%;height:100%;object-fit:contain}
.bc-tt{font-size:16px;font-weight:600;color:#000}
.bc-bd{font-size:13px;line-height:1.35;color:#636366;margin-bottom:12px}
.bc-steps{list-style:none;margin:0 0 14px;padding:0;counter-reset:bc-step}
.bc-step{position:relative;padding:0 0 8px 28px;font-size:13px;line-height:1.35}
.bc-step::before{counter-increment:bc-step;content:counter(bc-step);position:absolute;left:0;top:0;
  width:18px;height:18px;border-radius:50%;background:var(--bc-accent);color:#fff;font-size:11px;
  font-weight:600;display:flex;align-items:center;justify-content:center}
.bc-step-l{display:block;font-weight:600;color:#1c1c1e}
.bc-step-w{display:block;color:#636366;margin-top:1px;font-size:12px}
.bc-btn{display:block;width:100%;padding:12px;background:var(--bc-accent);color:#fff;border:none;
  border-radius:12px;font-size:16px;font-weight:600;cursor:pointer;text-align:center;
  text-decoration:none;-webkit-tap-highlight-color:transparent}
.bc-btn:active{box-shadow:inset 0 0 0 9em #0002}
.bc-cb{font-size:11px;color:#636366;text-align:center;margin-top:6px}
#bc-open-safari-fallback{overflow-wrap:anywhere;word-break:break-all;text-align:left}
.bc-privacy{font-size:12px;color:#636366;line-height:1.4;margin-top:12px}
.bc-noaff{font-size:11px;color:#636366;line-height:1.3;margin-top:6px;text-align:center}
.bc-det{margin-top:10px}
.bc-det summary{font-size:13px;color:var(--bc-accent);cursor:pointer;list-style:none;padding:2px 0}
.bc-det summary::before{content:'\\25B8  '}
.bc-det[open] summary::before{content:'\\25BE  '}
.bc-det p{font-size:12px;color:#636366;line-height:1.4;padding:6px 0 2px}
.bc-det a{color:var(--bc-accent)}
.bc-stuck{display:block;font-size:12px;color:var(--bc-accent);text-align:center;margin-top:4px;
  padding:6px 0;text-decoration:none}
.bc-ret{font-size:16px;font-weight:600}
.bc-reload{display:block;width:100%;padding:11px;margin-top:8px;background:none;
  border:1px solid var(--bc-accent);border-radius:12px;font-size:15px;font-weight:600;color:var(--bc-accent);
  cursor:pointer;text-align:center;-webkit-tap-highlight-color:transparent}
.bc-reload:active{box-shadow:inset 0 0 0 9em var(--bc-accent);color:#fff}
.bc-dis{display:block;width:100%;padding:8px;background:none;border:none;font-size:14px;
  color:#636366;cursor:pointer;text-align:center;margin-top:4px;
  -webkit-tap-highlight-color:transparent}
.bc-dont{font-size:12px;padding:4px 12px;margin-top:0}
@media(prefers-color-scheme:dark){
  #bc-s{background:#1c1c1e}
  .bc-tt,.bc-step-l{color:#fff}
  .bc-bd,.bc-step-w,.bc-cb,.bc-det p,.bc-privacy,.bc-noaff{color:#98989f}
  .bc-dis{color:#98989f}
  .bc-reload{color:#0a84ff;border-color:#0a84ff}
  .bc-reload:active{box-shadow:inset 0 0 0 9em #0a84ff;color:#1c1c1e}
  .bc-h{background:#48484a}
  .bc-det summary,.bc-det a,.bc-stuck{color:${
    accent === DEFAULT_ACCENT ? '#0a84ff' : `color-mix(in srgb,${esc(accent)} 40%,#fff)`
  }}
}
</style>
<div id="beacio-overlay">
<div id="bc-s" role="dialog" aria-label="${esc(title)}">
  <div class="bc-h"></div>
  <div class="bc-hdr">
    <div class="bc-ic">${
      logoUrl
        ? `<img src="${esc(logoUrl)}" alt="" aria-hidden="true">`
        : '<svg viewBox="0 0 24 24"><path d="M12 2L7 7l5 5-5 5 5 5V2zm0 6.83L10.83 7 12 5.83v2.34zm0 8.34L10.83 17 12 15.83v1.34zM17 7l-5 5 5 5-2.12 2.12L12 17l-2.88 2.12L7 17l5-5-5-5 2.12-2.12L12 7l2.88-2.12L17 7z"/></svg>'
    }</div>
    <div class="bc-tt">${esc(title)}</div>
  </div>
  <div class="bc-bd">${esc(fill(body, operatorName, deviceName))}</div>
  <ol class="bc-steps">${stepsHtml}</ol>
  ${ctaHtml}
  ${returnHtml}
  <button class="bc-reload" id="bc-reload">${esc(t.reload)}</button>
  <details class="bc-det"><summary>${esc(t.howSummary)}</summary><p>${esc(t.howBody)} <a href="${esc(setupUrl)}" target="_blank" rel="noopener">${esc(t.howLink)}</a>.</p></details>
  ${
    themed
      ? // REQ-SDK-11 AC3: a VISIBLE privacy reassurance (the medical-market trust
        // angle) in place of the collapsed privacy <details> (the privacy
        // text appears once) — plus a no-affiliation microcopy line.
        // Device-agnostic, neutral install-path framing only (no
        // App-Store-approved/cleared/audited claims).
        `<p class="bc-privacy" id="bc-privacy">${esc(t.privacySummary)} — ${esc(privacyBody)}</p>` +
        `<p class="bc-noaff" id="bc-noaff">beacio is an independent Safari extension and is not affiliated with the device maker.</p>`
      : `<details class="bc-det"><summary>${esc(t.privacySummary)}</summary><p>${esc(privacyBody)}</p></details>`
  }
  <a class="bc-stuck" id="bc-stuck" href="${esc(setupUrl)}" target="_blank" rel="noopener">${esc(t.stillStuck)}</a>
  <button class="bc-dis" id="bc-dismiss">${esc(t.dismiss)}</button>
  <button class="bc-dis bc-dont" id="bc-dont-show">${esc(t.dontShowAgain)}</button>
</div>
</div>`;

  // REQ-PRD-03 AC4: persist the originating page so the return link survives the
  // round trip, and (best-effort) copy it — but the link above is the primary,
  // VISIBLE affordance. The empty #bc-cb line announces the copy only once
  // the write has SUCCEEDED, so the sheet never claims a copy that did not happen
  // (iOS Safari refuses a write made without a user gesture).
  // Gated on the SAME `roundTrip` discriminant that renders the return link,
  // so the clipboard is never written on the Home Screen sheet, whose own copy/paste
  // instruction is the user's step, not ours.
  if (roundTrip)
    {void saveReturnContext().then((copied) => {
      if (copied) {
        const hint = overlay.querySelector('#bc-cb');
        if (hint) {hint.textContent = fill(t.clipboardHint, operatorName);}
      }
    });}

  mountSheet(overlay, options.forceShow === true, onboardingUrl, operatorName, dismissDays);
  return overlay;
}
