/**
 * @beacio/detect#i18n — REQ-SDK-07
 *
 * The shared localized-string seam for the two user-facing surfaces in
 * @beacio/detect: the install banner (banner.ts) and the branded error
 * presenter (error-presenter.ts). The install banner is the SINGLE end-user
 * onboarding screen that replaces an integrator's third-party-browser alert, and it was
 * hardcoded English — only `text`/`buttonText` were overridable, so an integrator's
 * German users would see English at the make-or-break moment. This
 * module centralises every visible token into a typed string pack, ships a
 * built-in German (`de`) pack alongside the English (`en`) default, and exposes
 * one PURE selector with a documented policy. The German pack lives in
 * `i18n/de.ts`.
 *
 * Selection policy (resolveStrings):
 *   1. an explicit BCP-47 `lang` ALWAYS wins (prefix-matched: 'de', 'de-DE',
 *      'de-AT' all select the German pack);
 *   2. else the runtime's `navigator.language` is prefix-matched the same way
 *      (so a German-locale iPhone gets German with zero config);
 *   3. else English.
 * A caller-supplied partial `strings` object then deep-merges OVER the selected
 * pack, so an operator can override one field (e.g. just `buttonText`) without
 * restating the whole pack, in any language.
 *
 * Design constraints (mirroring banner.ts / error-presenter.ts):
 *  - The per-code packs are typed against the ONE `BeacioErrorCode` union in
 *    `../error-taxonomy` (a TYPE-only import — erased at build time). The packs
 *    no longer name Safari's grant control (since 2026-11-12: one wording on
 *    iPhone, iPad and Mac, naming the destination, Safari's extension settings),
 *    so they do not compose `IOS_GRANT_WORDING_CANONICAL` (R-52) any more.
 *    A code added to the taxonomy
 *    fails the compile of each pack's file (this one for EN, `i18n/de.ts` for
 *    DE) until both packs cover it, because each pack is annotated
 *    `LocaleStrings`; that is stronger than the hand-maintained test Record it
 *    replaced, and it fails in src.
 *  - All copy uses neutral install-path framing only — no "App Store approved /
 *    cleared / reviewed" language (feedback_no_app_store_status_claims).
 *  - `{operator}` is the ONLY interpolation token; banner.ts substitutes the
 *    resolved operator name into it (see fill()).
 *
 * SDK has zero external consumers, so adding the `lang`/`strings` seam is a free,
 * non-breaking change (project_sdk_no_consumers).
 */

// The stable code contract, from the single taxonomy. Type-only, so nothing is
// emitted.
import type { BeacioErrorCode } from '../error-taxonomy';
// The German pack (moved to its own module), for PACKS.
import { DE_STRINGS } from './i18n/de';

/** Funnel-state lead copy: a title + body shown at the top of the bottom sheet. */
export interface StateCopy {
  title: string;
  body: string;
}

/** A single setup step: the imperative label the user taps + its one-line "why". */
export interface SetupStepCopy {
  label: string;
  why: string;
}

/** A branded error card's headline + body. */
export interface ErrorCopy {
  title: string;
  body: string;
}

/** The error-presenter half of the pack — shared by presentError. */
export interface ErrorStrings {
  /** Dismiss button label on the error card. */
  dismiss: string;
  /** Retry affordance label (retriable errors only). */
  retry: string;
  /** Per-code branded headline. EVERY BeacioErrorCode is present (parity-guarded). */
  titles: Record<BeacioErrorCode, string>;
  /** Per-code branded body. EVERY BeacioErrorCode is present (parity-guarded). */
  messages: Record<BeacioErrorCode, string>;
  /** Late-document activation needs a reload rather than another site grant. */
  reloadRequired: ErrorCopy;
  /** Fallback copy for an unrecognised error (bare string / unknown DOMException). */
  generic: ErrorCopy;
}

/**
 * The complete visible-string surface of @beacio/detect. The built-in `en`/`de`
 * packs both define EXACTLY these keys (i18n.test.ts pins the parity), so a new
 * English-only string cannot silently bypass localization.
 */
export interface LocaleStrings {
  /** Primary CTA label on the not-installed sheet + the lightweight bar. */
  buttonText: string;
  /** Sheet soft-dismiss ("Not now") label — short suppression (REQ-PRD-08). */
  dismiss: string;
  /**
   * REQ-PRD-08: the EXPLICIT "Don't show again" opt-out label — the long-suppression
   * control, distinct from the soft "Not now" {@link dismiss} above.
   */
  dontShowAgain: string;
  /** Per-funnel-state lead copy (the 'active' state renders the toast instead). */
  states: {
    'not-installed': StateCopy;
    'installed-inactive': StateCopy;
    denied: StateCopy;
    /**
     * REQ-SDK-17: Private Browsing dead end. iOS Safari disables web extensions in
     * Private Browsing (no per-extension opt-in), so beacio is inert and the app
     * may already be installed — the recovery is to reopen the page in a normal
     * tab, NOT to install anything. A distinct hint (no install CTA, no steps).
     */
    'private-browsing': StateCopy;
    /**
     * The Home Screen web-app dead end. A page opened from a Home Screen
     * icon added with "Open as Web App" ON runs standalone, and Safari extensions
     * NEVER load there — so beacio is inert even when the app IS installed (the
     * standalone UA even drops the `Safari/` token, so the page looks like an
     * unsupported browser). The recovery is Safari itself, NOT another install, so
     * this is a distinct hint: no install CTA, no steps, and the
     * {@link openInSafari} escape hatch below instead.
     */
    'home-screen-web-app': StateCopy;
  };
  /** The ordered first-run step list (install → … → return). */
  steps: Array<SetupStepCopy>;
  /** Visible "Return to {operator}" CTA label. */
  returnCta: string;
  /** Sub-line explaining the link was also copied to the clipboard. */
  clipboardHint: string;
  /** Label of the `x-safari-` CTA on the Home Screen web-app sheet. */
  openInSafari: string;
  /**
   * Lead-in for the copy/paste fallback line, rendered immediately before
   * the page address. The `x-safari-` scheme can silently no-op inside a web app,
   * so the address itself is always VISIBLE and the sheet never dead-ends.
   */
  openInSafariFallback: string;
  /** "Reload page to re-check" control label. */
  reload: string;
  /** "How does setup work?" <details> summary. */
  howSummary: string;
  /** "How does setup work?" <details> body (ends with the linked guide phrase). */
  howBody: string;
  /** Linked phrase inside howBody that points at the setup guide. */
  howLink: string;
  /**
   * Privacy heading ("Privacy: Bluetooth data stays on your device"): the
   * privacy <details> summary, or the start of the visible privacy line on a
   * themed sheet.
   */
  privacySummary: string;
  /**
   * Privacy text under privacySummary. The built-in packs end it with
   * the privacy-policy pointer "beacio.com/privacy" instead of stating what is
   * or is not sent.
   */
  privacyBody: string;
  /** "Still stuck? Open the setup guide" affordance. */
  stillStuck: string;
  /** Lightweight bar banner heading ("Enable Bluetooth"). */
  barTitle: string;
  /** Lightweight bar banner body text. */
  barText: string;
  /** Once-only success toast text ("beacio is ready — select Connect …"). */
  readyToast: string;
  /** Error-presenter strings (shared with presentError). */
  error: ErrorStrings;
}

/**
 * The privacy-policy pointer: fastlane/metadata/en-US/privacy_url.txt without
 * its scheme. tests/detect/privacy-copy.test.ts (a) compares each built-in
 * pack's privacyBody ending with that file.
 */
type PrivacyPolicyPointer = 'beacio.com/privacy';

/**
 * What a BUILT-IN pack must satisfy beyond LocaleStrings: privacyBody
 * ends with a space and the privacy-policy pointer, and privacySummary contains
 * the word "Bluetooth" (intent, decided 2026-11-03: the heading speaks of
 * Bluetooth data, which the privacy policy says stays on the device; see
 * tests/detect/privacy-copy.test.ts (d)). Checked by the compiler
 * (`tsc --noEmit` in `npm run typecheck -w packages/core`) through
 * `satisfies BuiltInPack` on EN_STRINGS (here) and DE_STRINGS (i18n/de.ts);
 * `satisfies` is erased, so it adds no bundle bytes. The type matches that
 * ending and that word as text and nothing else ("No Bluetooth data collected"
 * contains the word). The other words of both fields are checked at runtime by
 * tests/detect/privacy-copy.test.ts, which matches a listed set of word stems
 * as substrings. A pack written without `satisfies BuiltInPack`, a caller's
 * `strings` override and BannerOptions.privacyBody are not checked. Not
 * re-exported from @beacio/core/detect.
 */
export type BuiltInPack = LocaleStrings & {
  readonly privacyBody: `${string} ${PrivacyPolicyPointer}`;
  readonly privacySummary: `${string}Bluetooth${string}`;
};

/**
 * English (default) pack — the byte-identical source of today's rendered copy.
 * `{operator}` is substituted by banner.ts with the resolved operator name.
 */
export const EN_STRINGS: LocaleStrings = {
  buttonText: 'Start Setup',
  dismiss: 'Not now',
  dontShowAgain: "Don't show again",
  states: {
    'not-installed': {
      title: 'Set Up Bluetooth in Safari',
      body: 'Follow the steps below to enable Bluetooth and return to {operator}.',
    },
    'installed-inactive': {
      title: 'Enable beacio in Safari',
      body: "beacio is installed but its Safari extension is off. Turn on beacio in Safari's extension settings, then return here.",
    },
    denied: {
      title: 'Allow beacio on this site',
      body: "beacio is enabled but not yet allowed here. Allow it on every website in Safari's extension settings.",
    },
    'private-browsing': {
      title: 'Private Browsing blocks extensions',
      body: 'Private Browsing disables Safari extensions, so beacio cannot run here — even if it is installed. Open this page in a normal tab to connect your device.',
    },
    'home-screen-web-app': {
      title: 'Open this page in Safari',
      body: 'This page is running as a Home Screen web app, where Safari extensions are unavailable — so beacio cannot run here even if it is installed. Open it in Safari, or re-add it to your Home Screen with “Open as Web App” turned off.',
    },
  },
  steps: [
    { label: 'Install beacio', why: 'A free one-time companion app from the App Store.' },
    { label: 'Open the app once', why: 'This adds the beacio extension to Safari.' },
    {
      label: 'Enable in Safari Settings',
      why: "Turn on beacio in Safari's extension settings.",
    },
    {
      label: 'Allow website access',
      why: "In Safari's extension settings, allow beacio on every website.",
    },
    {
      label: 'Allow Bluetooth on first scan',
      why: "If you're asked to let beacio use Bluetooth, choose Allow — you're asked only once.",
    },
    { label: 'Return and reload', why: 'Come back to this page, reload, and select Connect.' },
  ],
  returnCta: 'Return to {operator}',
  clipboardHint: 'Link also copied — paste it into Safari if this link does not reopen {operator}.',
  openInSafari: 'Open in Safari',
  openInSafariFallback: 'If nothing happens, copy this address into Safari:',
  reload: 'Reload page to re-check',
  howSummary: 'How does setup work?',
  howBody: "beacio uses a one-time companion app to enable its Safari extension. Once beacio is enabled in Safari's extension settings and allowed on every website, Bluetooth works in Safari.",
  howLink: 'See the full setup guide',
  privacySummary: 'Privacy: Bluetooth data stays on your device',
  privacyBody: 'beacio processes all Bluetooth data locally on your device. Details: beacio.com/privacy',
  stillStuck: 'Still stuck? Open the setup guide',
  barTitle: 'Enable Bluetooth',
  barText: 'Install Beacio, open the app, enable the Safari extension, then return here.',
  readyToast: 'beacio is ready — select Connect to pair your device with {operator}.',
  error: {
    dismiss: 'Dismiss',
    retry: 'Try again',
    titles: {
      INVALID_PARAMETER: 'Something went wrong',
      BLUETOOTH_UNAVAILABLE: 'Bluetooth is unavailable',
      EXTENSION_NOT_INSTALLED: 'Finish Bluetooth setup',
      EXTENSION_NOT_ENABLED: 'Allow beacio on this site',
      PERMISSION_DENIED: 'Allow Bluetooth to continue',
      CONSENT_REQUIRED: 'Action needs confirmation',
      DEVICE_NOT_FOUND: 'No device found',
      DEVICE_DISCONNECTED: 'Device disconnected',
      CONNECTION_TIMEOUT: 'Connection timed out',
      SERVICE_NOT_FOUND: 'Device feature unavailable',
      CHARACTERISTIC_NOT_FOUND: 'Device feature unavailable',
      CHARACTERISTIC_NOT_READABLE: 'Cannot read from device',
      CHARACTERISTIC_NOT_WRITABLE: 'Cannot send to device',
      CHARACTERISTIC_NOT_NOTIFIABLE: 'Live updates unavailable',
      GATT_OPERATION_FAILED: 'Connection interrupted',
      SCAN_ALREADY_IN_PROGRESS: 'Already searching',
      CONNECTION_LIMIT_REACHED: 'Too many devices connected',
      USER_CANCELLED: 'Connection cancelled',
      TIMEOUT: 'Operation timed out',
      WRITE_INCOMPLETE: 'Send incomplete',
    },
    messages: {
      INVALID_PARAMETER: 'The request could not be completed. Please reload the page and try again.',
      BLUETOOTH_UNAVAILABLE: 'Turn Bluetooth on, then try again.',
      EXTENSION_NOT_INSTALLED: 'Bluetooth is not enabled for this site yet. Finish setup, then try connecting again.',
      EXTENSION_NOT_ENABLED: "beacio is not allowed on this site yet. Allow it on every website in Safari's extension settings.",
      PERMISSION_DENIED: 'Bluetooth access was not granted. Select Connect yourself (Bluetooth starts only from your own action on the page), then allow access when asked.',
      CONSENT_REQUIRED: 'Check the connected device and confirm the intended action before sending it.',
      DEVICE_NOT_FOUND: 'No matching device was found. Switch your device on, keep it close, then try again.',
      DEVICE_DISCONNECTED: 'The connection to your device was lost. Reconnect to continue.',
      CONNECTION_TIMEOUT: 'Your device did not respond in time. Keep it close and powered on, then try again.',
      SERVICE_NOT_FOUND: 'A required feature was not found on this device. Check that it is the right device and try again.',
      CHARACTERISTIC_NOT_FOUND: 'A required feature was not found on this device. Check that it is the right device and try again.',
      CHARACTERISTIC_NOT_READABLE: 'This value cannot be read from your device. No action is needed for this control.',
      CHARACTERISTIC_NOT_WRITABLE: 'This value cannot be sent to your device. No action is needed for this control.',
      CHARACTERISTIC_NOT_NOTIFIABLE: 'This value does not support live updates on your device.',
      GATT_OPERATION_FAILED: 'Something interrupted the connection. Switch your device off and on, then try again.',
      SCAN_ALREADY_IN_PROGRESS: 'A device search is already running. Wait a moment, then try again.',
      CONNECTION_LIMIT_REACHED: 'Disconnect another device before connecting a new one.',
      USER_CANCELLED: 'No device was selected. Select Connect to try again whenever you are ready.',
      TIMEOUT: 'That took too long. Check your device is close and powered on, then try again.',
      WRITE_INCOMPLETE: 'The device may have received some data. Check its state before sending anything else.',
    },
    reloadRequired: {
      title: 'Reload this page',
      body: 'Reload this page and try again.',
    },
    generic: {
      title: 'Something went wrong',
      body: 'Something interrupted the connection. Please try again.',
    },
  },
} satisfies BuiltInPack;

/** The built-in packs, keyed by their primary BCP-47 language subtag. */
const PACKS: Record<string, LocaleStrings> = {
  en: EN_STRINGS,
  de: DE_STRINGS,
};

/**
 * The primary (language) subtag of a BCP-47 tag, lower-cased: 'de-DE' → 'de',
 * 'EN' → 'en'. Returns '' for an empty/garbage value so the caller falls back.
 */
function primarySubtag(lang: string | undefined): string {
  if (!lang || typeof lang !== 'string') {return '';}
  return lang.split('-', 1).at(0)?.trim().toLowerCase() ?? '';
}

/** The runtime UI language, or undefined when navigator is unavailable (SSR). */
function navigatorLanguage(): string | undefined {
  if (typeof navigator === 'undefined') {return undefined;}
  return navigator.language;
}

/**
 * Deep-merge a caller-supplied partial pack OVER a base pack, producing a new
 * pack (the bases are never mutated). Only plain objects are recursed; arrays
 * and scalars are replaced wholesale by the override when present. This is the
 * narrow merge the seam needs (no array element-wise merge), kept dependency-free.
 */
function deepMerge<T>(base: T, override: DeepPartial<T> | undefined): T {
  if (override === undefined || override === null) {return base;}
  if (Array.isArray(base) || typeof base !== 'object' || base === null) {
    // Scalar / array leaf: an override of the right kind replaces it.
    return override as T;
  }
  const out: { [key: string]: string | number | boolean | object | null } = { ...(base as { [key: string]: string | number | boolean | object | null }) };
  for (const key of Object.keys(override)) {
    const o = (override as { [key: string]: string | number | boolean | object | null })[key];
    if (o === undefined) {continue;}
    out[key] = deepMerge((base as { [key: string]: string | number | boolean | object | null })[key], o as never);
  }
  return out as T;
}

/** A recursively-optional view of a type, for partial `strings` overrides. */
export type DeepPartial<T> = T extends Array<infer U>
  ? Array<U>
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T;

/** Options shared by the banner + error presenter for selecting localized copy. */
export interface ResolveStringsOptions {
  /** Explicit BCP-47 language tag. Always wins when its primary subtag is known. */
  lang?: string;
  /** Partial overrides deep-merged over the selected pack (any field, any depth). */
  strings?: DeepPartial<LocaleStrings>;
}

/**
 * PURE locale selector implementing the REQ-SDK-07 policy:
 *   explicit `lang` (prefix-matched) > navigator.language (prefix-matched) > English,
 * then a partial `strings` override deep-merged over the selected pack.
 *
 * Pure + side-effect-free: it reads navigator.language only when no explicit
 * `lang` is given, and never mutates the built-in packs. An unknown subtag falls
 * through to English (never throws). Returns a fresh object when an override is
 * supplied, else the shared pack reference (so identity checks against EN/DE_STRINGS
 * hold for the no-override path the tests assert).
 */
export function resolveStrings(options: ResolveStringsOptions = {}): LocaleStrings {
  const explicit = primarySubtag(options.lang);
  const selected =
    (explicit && PACKS[explicit]) ||
    (PACKS[primarySubtag(navigatorLanguage())]) ||
    EN_STRINGS;
  return options.strings ? deepMerge(selected, options.strings) : selected;
}
