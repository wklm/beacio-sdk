import React from 'react';
import { screen } from '@testing-library/react';
import * as InstallationWizardModule from '../../src/components/InstallationWizard';

import { renderSettled } from '../helpers/settle';
import { installationWizardFixture } from './__testsupport__/installation-wizard';

const { InstallationWizard } = InstallationWizardModule;
vi.mock('../../src/core/ExtensionDetector');

describe("InstallationWizard", () => {
  const fixture = installationWizardFixture();

// REQ-SDK-11: the wizard is themeable (tier-2 co-brand) — the same surface as the
  // @beacio/detect banner. A co-branding integrator must be able to swap
  // the default accent + beacio glyph + "Bluetooth Required" chrome for its own accent,
  // logo, and device-specific copy, plus the medical-market trust surfaces (a
  // VISIBLE privacy line, "Privacy: Bluetooth data stays on your device" since
  // and a "not affiliated with the device maker" microcopy). These FAIL
  // on the current tree: the props do not exist (TS compile error) and the themed
  // DOM / visible-privacy / no-affiliation nodes are absent.
  describe('REQ-SDK-11 themeable wizard (tier-2 co-brand)', () => {
    // jsdom normalizes inline-style hex colors to rgb(), so assertions are made
    // against the rgb forms: #006edb -> rgb(0, 110, 219); #c8102e -> rgb(200, 16, 46).
    const DEFAULT_ACCENT_RGB = 'rgb(0, 110, 219)';
    const BRAND_ACCENT_RGB = 'rgb(200, 16, 46)';
    // The reassurance AC3 looks for. The absolute claims "no data
    // collected" and "never collected" are not accepted (crash reports are on by
    // default).
    const REASSURANCE = /processed locally|stays on your/i;
    beforeEach(() => {
      fixture.mockDetector.detectInstallState.mockResolvedValue('not-installed');
    });

    it('AC1/AC2: applies the integrator accent + logo <img> + device-specific copy', async () => {
      const { container } = await renderSettled(
        <InstallationWizard
          operatorName="ACME & CO"
          accentColor="#c8102e"
          brandLogoUrl="https://app.example.com/logo.svg"
          deviceName="ACME SPEAKER"
          body="Connect your ACME SPEAKER in Safari to control it from app.example.com."
        />
      );

      expect(container.querySelector('[data-beacio-wizard-body]')).toBeInTheDocument();

      // (1) the accent reaches the icon tile + the primary CTA (inline styles).
      const icon = container.querySelector('[data-beacio-wizard-icon]') as HTMLElement;
      const action = container.querySelector('[data-beacio-wizard-action]') as HTMLElement;
      expect(icon.style.background).toBe(BRAND_ACCENT_RGB);
      expect(action.style.background).toBe(BRAND_ACCENT_RGB);
      // The default beacio accent is gone from those themed nodes.
      expect(icon.style.background).not.toBe(DEFAULT_ACCENT_RGB);
      expect(action.style.background).not.toBe(DEFAULT_ACCENT_RGB);

      // (2) the operator logo renders as an <img> and the beacio inline <svg> glyph is gone.
      const img = icon.querySelector('img');
      expect(img).not.toBeNull();
      expect(img!.getAttribute('src')).toBe('https://app.example.com/logo.svg');
      expect(icon.querySelector('svg')).toBeNull();

      // (3) the device-specific / overridden copy is shown.
      const body = container.querySelector('[data-beacio-wizard-body]');
      expect(body?.textContent).toContain('ACME SPEAKER');
      expect(body?.textContent).toContain('Connect your ACME SPEAKER in Safari');
    });

    it('AC3: surfaces a VISIBLE privacy line (outside <details>) + a "not affiliated" microcopy line', async () => {
      const { container } = await renderSettled(
        <InstallationWizard operatorName="ACME & CO" accentColor="#c8102e" deviceName="ACME SPEAKER" />
      );

      expect(container.querySelector('[data-beacio-wizard-body]')).toBeInTheDocument();

      // A visible reassurance line NOT nested in a <details>. queryAllByText matches
      // an element's own text nodes; textContent would also match the wrappers
      // around the whole wizard, which sit outside <details> (the control below
      // checks the unthemed wizard).
      const visible = screen.queryAllByText(REASSURANCE).filter((n) => n.closest('details') === null);
      expect(visible).toHaveLength(1);
      expect(visible[0]).toHaveAttribute('data-beacio-wizard-privacy');

      // A "not affiliated with the device maker" microcopy line (no-affiliation rule).
      expect(container.textContent || '').toMatch(/not affiliated|not made by|independent/i);
      // No App-Store-approved/cleared/audited language.
      expect(container.textContent || '').not.toMatch(/approved|cleared|audited|reviewed by/i);
    });

    it('AC3 control: an unthemed wizard holds the reassurance only in the collapsed disclosure', async () => {
      await renderSettled(<InstallationWizard operatorName="X" />);

      expect(screen.getByText('Bluetooth Required')).toBeInTheDocument();

      const holders = screen.queryAllByText(REASSURANCE);
      expect(holders.map((n) => n.tagName.toLowerCase())).toEqual(['summary']);
      expect(holders[0].closest('details')).not.toBeNull();
    });

    // getAllByText matches an element's own text nodes, so each copy counts once.
    it('a themed wizard shows the privacy heading and body exactly once, as the visible line', async () => {
      await renderSettled(<InstallationWizard operatorName="ACME & CO" accentColor="#c8102e" deviceName="ACME SPEAKER" />);

      expect(screen.getByText('Bluetooth Required')).toBeInTheDocument();

      for (const text of [/Privacy: Bluetooth data stays on your device/, /processes all Bluetooth data locally/]) {
        const holders = screen.getAllByText(text);
        expect(holders).toHaveLength(1);
        expect(holders[0]).toHaveAttribute('data-beacio-wizard-privacy');
        expect(holders[0].closest('details')).toBeNull();
      }
    });

    it('control: an unthemed wizard shows the privacy heading and body once, in the collapsed disclosure', async () => {
      await renderSettled(<InstallationWizard operatorName="X" />);

      expect(screen.getByText('Bluetooth Required')).toBeInTheDocument();

      for (const text of [/Privacy: Bluetooth data stays on your device/, /processes all Bluetooth data locally/]) {
        const holders = screen.getAllByText(text);
        expect(holders).toHaveLength(1);
        expect(holders[0].closest('details')).not.toBeNull();
      }
    });

    it('AC2 (injection guard): a non-http brandLogoUrl renders NO <img> with that src', async () => {
      for (const bad of ['javascript:alert(1)', 'data:text/html,<script>1</script>', 'ftp://x/y.svg']) {
        const { container, unmount } = await renderSettled(
          <InstallationWizard operatorName="ACME & CO" accentColor="#c8102e" brandLogoUrl={bad} />
        );
        expect(container.querySelector('[data-beacio-wizard-body]')).toBeInTheDocument();
        const imgs = Array.from(container.querySelectorAll<HTMLImageElement>('img'));
        expect(imgs.some((i) => (i.getAttribute('src') || '') === bad)).toBe(false);
        unmount();
      }
    });

    it('REGRESSION: omitting theme props preserves the default beacio theme', async () => {
      const { container } = await renderSettled(<InstallationWizard operatorName="X" />);

      expect(screen.getByText('Bluetooth Required')).toBeInTheDocument();

      // Default beacio accent on the icon tile; the beacio inline <svg> is present; no <img>.
      const icon = container.querySelector('[data-beacio-wizard-icon]') as HTMLElement;
      expect(icon.style.background).toBe(DEFAULT_ACCENT_RGB);
      expect(icon.querySelector('svg')).not.toBeNull();
      expect(container.querySelector('img')).toBeNull();
    });

    // White on the old #007aff default measured 4.02:1, under WCAG AA (4.5:1).
    // Every colour is read from the rendered inline styles and measured, so the
    // default fails if its text does not clear AA, whatever the hex.
    it('AA: the default accent is #006edb on every accent node and its text clears AA', async () => {
      const parse = (value: string) => {
        const v = value.trim().toLowerCase();
        if (v === 'white') {return [255, 255, 255];}
        const rgb = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(v);
        if (!rgb) {throw new Error(`unsupported colour value ${value}`);}
        return rgb.slice(1, 4).map(Number);
      };
      const linear = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      const luminance = ([r, g, b]: Array<number>) =>
        0.2126 * linear(r / 255) + 0.7152 * linear(g / 255) + 0.0722 * linear(b / 255);
      const contrast = (a: string, b: string) => {
        const [hi, lo] = [luminance(parse(a)), luminance(parse(b))].sort((x, y) => y - x);
        return (hi + 0.05) / (lo + 0.05);
      };

      const { container } = await renderSettled(<InstallationWizard operatorName="X" />);
      expect(container.querySelector('[data-beacio-wizard-action]')).toBeInTheDocument();
      const q = (sel: string) => container.querySelector(sel) as HTMLElement;
      const sheet = q('[data-beacio-wizard-sheet]');
      const icon = q('[data-beacio-wizard-icon]');
      const action = q('[data-beacio-wizard-action]');
      const stepNums = Array.from(container.querySelectorAll<HTMLElement>('[data-beacio-wizard-steps] span[aria-hidden="true"]'));
      const summary = q('[data-beacio-wizard-details] summary');
      expect(stepNums.length).toBeGreaterThan(0);

      // Text on the accent fill (CTA + step numbers), and accent text on the sheet.
      expect(contrast(action.style.color, action.style.backgroundColor)).toBeGreaterThanOrEqual(4.5);
      for (const n of stepNums) {
        expect(contrast(n.style.color, n.style.backgroundColor)).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(summary.style.color, sheet.style.backgroundColor)).toBeGreaterThanOrEqual(4.5);

      for (const fill of [icon, action, ...stepNums]) {
        expect(fill.style.backgroundColor).toBe(DEFAULT_ACCENT_RGB);
      }
      expect(summary.style.color).toBe(DEFAULT_ACCENT_RGB);
    });
  });

// The wizard's secondary text (the body, each step's "why", the disclosure body,
  // the visible co-brand privacy and no-affiliation lines, and "Not now") is copy the user
  // must read, so it clears AA on the sheet behind it (#8e8e93 on #fff measured 3.26:1).
  // Each style must still read as secondary: its contrast stays below the title's.
  describe('secondary text clears AA on the sheet', () => {
    const BRAND_PROPS = { operatorName: 'ACME & CO', accentColor: '#c8102e', deviceName: 'ACME SPEAKER' };

    const parse = (value: string) => {
      const rgb = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(value.trim().toLowerCase());
      if (!rgb) {throw new Error(`unsupported colour value ${value}`);}
      return rgb.slice(1, 4).map(Number);
    };
    const linear = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const luminance = ([r, g, b]: Array<number>) =>
      0.2126 * linear(r / 255) + 0.7152 * linear(g / 255) + 0.0722 * linear(b / 255);
    const contrast = (a: string, b: string) => {
      const [hi, lo] = [luminance(parse(a)), luminance(parse(b))].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    /** The nearest painted inline background at or above `el`: the surface its text sits on. */
    const surfaceBehind = (el: HTMLElement) => {
      for (let n: HTMLElement | null = el; n; n = n.parentElement) {
        const bg = n.style.backgroundColor;
        if (bg && bg !== 'transparent') {return n;}
      }
      throw new Error('no background at or above the text');
    };

    beforeEach(() => {
      fixture.mockDetector.detectInstallState.mockResolvedValue('not-installed');
    });

    it.each([
      ['default props', '[data-beacio-wizard-body]', {}],
      ['default props', '[data-beacio-wizard-steps] li > span:last-child', {}],
      ['default props', '[data-beacio-wizard-details] p', {}],
      ['default props', '[data-beacio-wizard-dismiss]', {}],
      ['ACME & CO props', '[data-beacio-wizard-privacy]', BRAND_PROPS],
      ['ACME & CO props', '[data-beacio-wizard-noaffiliation]', BRAND_PROPS],
    ])('(%s) %s clears AA on the sheet and stays secondary to the title', async (_label, selector, props) => {
      const { container } = await renderSettled(<InstallationWizard {...props} />);
      const nodes = Array.from(container.querySelectorAll<HTMLElement>(selector));
      expect(nodes.length).toBeGreaterThan(0);

      const title = container.querySelector('[data-beacio-wizard-title]') as HTMLElement;
      const primary = contrast(title.style.color, surfaceBehind(title).style.backgroundColor);
      for (const el of nodes) {
        const surface = surfaceBehind(el);
        expect(surface).toHaveAttribute('data-beacio-wizard-sheet');
        const secondary = contrast(el.style.color, surface.style.backgroundColor);
        expect(secondary).toBeGreaterThanOrEqual(4.5);
        expect(secondary).toBeLessThan(primary);
      }
    });
  });
});
