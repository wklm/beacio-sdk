import React, { useEffect, useState, useCallback } from 'react';
import { SETUP_URL, BEACIO_EVENTS } from '@beacio/core';
// REQ-PRD-03: reuse the SINGLE canonical onboarding copy block authored in
// @beacio/core/detect so the web banner and this react wizard never drift on the
// decisive every-website grant in Safari's extension settings + the first-scan
// Bluetooth prompt. The privacy heading and default privacy text come from the
// same English pack, so the wizard and the install sheet show the
// same English privacy copy.
// The return record (`beacio_return`) is core's: the wizard saves and reads it through
// saveReturnContext / getReturnContext, and removes it with forgetReturnContext once the
// extension is active (so an app that never runs initBeacio removes it too).
import {
  EN_STRINGS,
  SETUP_STEPS,
  forgetReturnContext,
  getReturnContext,
  saveReturnContext,
} from '@beacio/core/detect';
import { ExtensionDetector } from '../core/ExtensionDetector';
import type { ExtensionInstallState } from '../core/ExtensionDetector';

interface InstallationWizardProps {
  onComplete?: () => void;
  onInstalledInactive?: () => void;
  /** Preferred onboarding URL override */
  startOnboardingUrl?: string;
  /** App Store URL override */
  appStoreUrl?: string;
  /** Operator/app name shown in the prompt */
  operatorName?: string;
  /**
   * REQ-SDK-11 (tier-2 co-brand): integrator accent colour applied to the icon tile,
   * step bullets, primary CTA, and return link. Defaults to the beacio
   * blue (#006edb), which carries white text at WCAG AA.
   */
  accentColor?: string;
  /**
   * REQ-SDK-11: integrator logo, restricted to an http(s) URL (no raw markup) so it
   * can never inject script. Validated with `new URL()`; a non-http value is
   * dropped and the default beacio glyph is kept. Rendered as an <img>.
   */
  brandLogoUrl?: string;
  /** REQ-SDK-11: the connected device's display name (e.g. "ACME SPEAKER"). */
  deviceName?: string;
  /** REQ-SDK-11: one-shot lead body copy override (e.g. "Connect your ACME SPEAKER …"). */
  body?: string;
  /**
   * REQ-SDK-11: privacy body override (the medical-market trust line); defaults to
   * `EN_STRINGS.privacyBody` from @beacio/core/detect.
   */
  privacyBody?: string;
  className?: string;
}

/**
 * REQ-SDK-11 AC2 injection guard (mirrors @beacio/core/detect banner.ts safeLogoUrl):
 * an integrator logo is accepted ONLY as a URL resolving to an http(s) resource. A
 * `javascript:`/`data:`/`ftp:` (or any non-http) value is rejected so it can never
 * inject script; relative URLs resolve against the page origin and are allowed.
 * Returns the resolved absolute URL when safe, else null. Never throws.
 */
function safeLogoUrl(raw: string | undefined): string | null {
  if (!raw || typeof raw !== 'string') {return null;}
  const base = typeof window !== 'undefined' ? window.location.href : 'https://beacio.com';
  try {
    const u = new URL(raw, base);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

export const navigationController = {
  navigateToUrl(url: string) {
    window.location.href = url;
  }
};

/**
 * InstallationWizard - iOS-native style extension installation prompt.
 *
 * Renders as a bottom sheet overlay on iOS Safari, or a simple
 * inline message on other platforms.
 */
export function InstallationWizard({
  onComplete,
  onInstalledInactive,
  startOnboardingUrl,
  appStoreUrl,
  operatorName,
  accentColor,
  brandLogoUrl,
  deviceName,
  body,
  privacyBody,
  className,
}: InstallationWizardProps) {
  const [installState, setInstallState] = useState<ExtensionInstallState>('not-installed');
  const [isChecking, setIsChecking] = useState(true);
  const [dismissed, setDismissed] = useState(false);
  // "Link also copied" is shown only once the clipboard write has succeeded.
  const [copied, setCopied] = useState(false);
  const [detector] = React.useState(() => new ExtensionDetector());

  const displayName = operatorName || (typeof document !== 'undefined' ? document.title : '') || 'this website';

  // REQ-SDK-11 (tier-2 co-brand): resolve the optional theme. The accent defaults
  // to the beacio blue (#006edb, white text at WCAG AA) and is the only source of
  // the accent on the four nodes below; the logo is URL-validated (else the
  // beacio glyph is kept); `themed` swaps the collapsed privacy <details> for the
  // VISIBLE privacy line + the no-affiliation microcopy (the medical-market trust angle).
  const accent = accentColor || '#006edb';
  const logoUrl = safeLogoUrl(brandLogoUrl);
  const themed = Boolean(accentColor || logoUrl || deviceName);
  const themedIconStyle: React.CSSProperties = { ...iconStyle, background: accent };
  const themedButtonStyle: React.CSSProperties = { ...buttonStyle, background: accent };
  const themedStepNumStyle: React.CSSProperties = { ...stepNumStyle, background: accent };
  const themedReturnStyle: React.CSSProperties = { ...returnStyle, color: accent };
  // The lead body copy: a top-level `body` override wins, else the default copy
  // (now device-aware when a deviceName is supplied).
  const bodyText =
    body ||
    `To connect to your device, ${displayName}${deviceName ? ` needs to reach your ${deviceName} and` : ''} needs the Beacio Safari extension.`;
  const privacyText = privacyBody || EN_STRINGS.privacyBody;

  useEffect(() => {
    const checkInstallation = async () => {
      setIsChecking(true);
      try {
        const state = await detector.detectInstallState();
        setInstallState(state);
        if (state === 'active') {
          forgetReturnContext();
          onComplete?.();
        } else if (state === 'installed-inactive') {
          onInstalledInactive?.();
        }
      } catch {
        setInstallState('not-installed');
      } finally {
        setIsChecking(false);
      }
    };

    void checkInstallation();

    const handleReady = () => {
      forgetReturnContext();
      setInstallState('active');
      onComplete?.();
    };
    window.addEventListener(BEACIO_EVENTS.EXTENSION_READY, handleReady);
    return () => window.removeEventListener(BEACIO_EVENTS.EXTENSION_READY, handleReady);
  }, [detector, onComplete, onInstalledInactive]);

  const handleInstall = useCallback(() => {
    // Save return context before redirecting: core writes the record synchronously, then copies
    // the page URL; "Link also copied" shows only once that copy succeeded.
    void saveReturnContext().then((copied) => {
      if (copied) {setCopied(true);}
    });
    navigationController.navigateToUrl(startOnboardingUrl || appStoreUrl || SETUP_URL);
  }, [appStoreUrl, startOnboardingUrl]);

  const handleDismiss = useCallback(() => {
    setDismissed(true);
    try {
      localStorage.setItem(
        'beacio_dismiss_until',
        String(Date.now() + 14 * 86_400_000)
      );
    } catch { /* noop */ }
  }, []);

  if (isChecking) {return null;}
  if (installState === 'active' || dismissed) {return null;}

  return (
    <div className={className} style={overlayStyle} data-beacio-wizard="" data-beacio-state={installState}>
      <div style={sheetStyle} onClick={(e) => e.stopPropagation()} data-beacio-wizard-sheet="">
        <div style={handleBarStyle} data-beacio-wizard-handle="" />

        <div style={headerStyle} data-beacio-wizard-header="">
          <div style={themedIconStyle} data-beacio-wizard-icon="">
            {logoUrl ? (
              // REQ-SDK-11: URL-validated integrator logo replaces the beacio glyph.
              <img src={logoUrl} alt="" aria-hidden="true" style={logoImgStyle} />
            ) : (
              <svg viewBox="0 0 24 24" width="22" height="22" fill="white" aria-hidden="true">
                <path d="M17.71 7.71L12 2h-1v7.59L6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 11 14.41V22h1l5.71-5.71-4.3-4.29 4.3-4.29zM13 5.83l1.88 1.88L13 9.59V5.83zm1.88 10.46L13 18.17v-3.76l1.88 1.88z"/>
              </svg>
            )}
          </div>
          <div style={titleStyle} data-beacio-wizard-title="">Bluetooth Required</div>
        </div>

        <div style={bodyStyle} data-beacio-wizard-body="">
          {bodyText}
        </div>

        {/* REQ-PRD-03: the real tapped sequence, each grant with its "why" — the
            every-website grant + the first-scan Bluetooth prompt — reused from @beacio/core/detect. */}
        <ol style={stepsStyle} data-beacio-wizard-steps="">
          {SETUP_STEPS.map((s, i) => (
            <li key={s.label} style={stepStyle}>
              <span style={themedStepNumStyle} aria-hidden="true">{i + 1}</span>
              <span style={stepLabelStyle}>{s.label}</span>
              <span style={stepWhyStyle}>{s.why}</span>
            </li>
          ))}
        </ol>

          <button type="button" style={themedButtonStyle} onClick={handleInstall} data-beacio-wizard-action="">
          {installState === 'installed-inactive' ? 'Finish Safari Setup' : 'Start Setup'}
          </button>

        {/* REQ-PRD-03 AC4: VISIBLE, origin-correct return affordance. */}
        <a style={themedReturnStyle} href={getReturnContext().url} data-beacio-wizard-return="">
          Return to {displayName}
        </a>
        {copied && (
          <p style={clipboardNoteStyle} data-beacio-wizard-clipboard-note="">
            Link also copied — paste it into Safari if this link does not reopen {displayName}.
          </p>
        )}

        {/* REQ-SDK-11 AC3: co-brand (themed) prompts show VISIBLE trust surfaces in
            place of the collapsed <details> (the privacy text appears once) —
            the medical-market privacy reassurance (EN_STRINGS.privacySummary) +
            a no-affiliation microcopy line. Neutral install-path framing only
            (no App-Store-approved/cleared/audited claims). */}
        {themed ? (
          <>
            <p style={visiblePrivacyStyle} data-beacio-wizard-privacy="">
              {EN_STRINGS.privacySummary} — {privacyText}
            </p>
            <p style={noAffiliationStyle} data-beacio-wizard-noaffiliation="">
              Beacio is an independent Safari extension and is not affiliated with the device maker.
            </p>
          </>
        ) : (
          <details style={detailsStyle} data-beacio-wizard-details="">
            <summary style={summaryStyle}>{EN_STRINGS.privacySummary}</summary>
            <p style={detailsTextStyle}>{privacyText}</p>
          </details>
        )}

        <button type="button" style={dismissStyle} onClick={handleDismiss} data-beacio-wizard-dismiss="">
          Not now
        </button>
      </div>
    </div>
  );
}

// Inline styles matching the iOS-native bottom sheet design
const overlayStyle: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  zIndex: 2_147_483_647,
  display: 'flex',
  alignItems: 'flex-end',
  justifyContent: 'center',
  background: 'rgba(0,0,0,0.4)',
  fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif',
  backdropFilter: 'blur(4px)',
};

const sheetStyle: React.CSSProperties = {
  background: '#fff',
  borderRadius: '16px 16px 0 0',
  padding: '12px 24px 34px',
  maxWidth: 420,
  width: '100%',
};

const handleBarStyle: React.CSSProperties = {
  width: 36,
  height: 5,
  borderRadius: 3,
  background: '#d1d1d6',
  margin: '0 auto 16px',
};

const headerStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  marginBottom: 12,
};

const iconStyle: React.CSSProperties = {
  width: 40,
  height: 40,
  borderRadius: 10,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
};

const titleStyle: React.CSSProperties = {
  fontSize: 17,
  fontWeight: 600,
  color: '#000',
};

const bodyStyle: React.CSSProperties = {
  fontSize: 15,
  lineHeight: 1.4,
  color: '#636366',
  marginBottom: 16,
};

const stepsStyle: React.CSSProperties = {
  listStyle: 'none',
  margin: '0 0 18px',
  padding: 0,
  counterReset: 'bc-step',
};

const stepStyle: React.CSSProperties = {
  position: 'relative',
  padding: '0 0 12px 30px',
  fontSize: 14,
  lineHeight: 1.4,
};

const stepNumStyle: React.CSSProperties = {
  position: 'absolute',
  left: 0,
  top: 0,
  width: 20,
  height: 20,
  borderRadius: '50%',
  color: '#fff',
  fontSize: 12,
  fontWeight: 600,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
};

const stepLabelStyle: React.CSSProperties = {
  display: 'block',
  fontWeight: 600,
  color: '#1c1c1e',
};

const stepWhyStyle: React.CSSProperties = {
  display: 'block',
  color: '#636366',
  marginTop: 2,
};

const returnStyle: React.CSSProperties = {
  display: 'block',
  width: '100%',
  padding: 14,
  marginTop: 10,
  fontSize: 17,
  fontWeight: 600,
  textAlign: 'center',
  textDecoration: 'none',
  boxSizing: 'border-box',
};

const clipboardNoteStyle: React.CSSProperties = {
  fontSize: 12,
  color: '#636366',
  textAlign: 'center',
  marginTop: 8,
};

const buttonStyle: React.CSSProperties = {
  display: 'block',
  width: '100%',
  padding: 14,
  color: '#fff',
  border: 'none',
  borderRadius: 12,
  fontSize: 17,
  fontWeight: 600,
  cursor: 'pointer',
  textAlign: 'center',
};

const detailsStyle: React.CSSProperties = {
  marginTop: 16,
};

// Unthemed only (a themed prompt has no <details>), so always the default accent.
const summaryStyle: React.CSSProperties = {
  color: '#006edb',
  fontSize: 15,
  cursor: 'pointer',
  padding: '4px 0',
};

const detailsTextStyle: React.CSSProperties = {
  fontSize: 13,
  color: '#636366',
  lineHeight: 1.5,
  padding: '8px 0 4px',
};

// REQ-SDK-11: integrator logo <img> fills the accent tile (object-fit so any aspect
// ratio sits inside the rounded square without distortion).
const logoImgStyle: React.CSSProperties = {
  width: '100%',
  height: '100%',
  objectFit: 'contain',
};

// REQ-SDK-11 AC3: the VISIBLE privacy reassurance line and the no-affiliation
// microcopy, for the medical-market trust angle.
const visiblePrivacyStyle: React.CSSProperties = {
  fontSize: 13,
  color: '#636366',
  lineHeight: 1.5,
  marginTop: 16,
};

const noAffiliationStyle: React.CSSProperties = {
  fontSize: 12,
  color: '#636366',
  lineHeight: 1.4,
  marginTop: 8,
  textAlign: 'center',
};

const dismissStyle: React.CSSProperties = {
  display: 'block',
  width: '100%',
  padding: 12,
  background: 'none',
  border: 'none',
  fontSize: 15,
  color: '#636366',
  cursor: 'pointer',
  textAlign: 'center',
  marginTop: 8,
};
