import type { MockInstance } from 'vitest';
import React from 'react';
import { screen, fireEvent, act } from '@testing-library/react';
import * as InstallationWizardModule from '../../src/components/InstallationWizard';

import { renderSettled } from '../helpers/settle';
import { installationWizardFixture } from './__testsupport__/installation-wizard';

const { InstallationWizard } = InstallationWizardModule;
vi.mock('../../src/core/ExtensionDetector');

describe("InstallationWizard", () => {
  const fixture = installationWizardFixture();

// U66: the "Return to <operator>" link keeps its pre-tap visibility (REQ-PRD-03/07
  // AC4), but (a) "Link also copied" may be shown only after a copy has SUCCEEDED: the
  // first render has made no copy, and a refused write (iOS Safari refuses one without a
  // user gesture) copied nothing; and (b) the link is an accent-coloured text link whose
  // label clears AA on the surface behind it. White on its own #34c759 fill measured 2.22:1.
  describe('return affordance: no unearned copy claim, AA label', () => {
    const BRAND_PROPS = { operatorName: 'ACME & CO', accentColor: '#c8102e', deviceName: 'ACME SPEAKER' };
    const NOTE = '[data-beacio-wizard-clipboard-note]';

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
      throw new Error('no background at or above the return link');
    };

    const setClipboard = (writeText: (text: string) => Promise<void>) => {
      const mock = vi.fn(writeText);
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: mock } });
      return mock;
    };
    const refusedWrite = () => {
      const refusal = Promise.reject(new DOMException('Document is not focused.', 'NotAllowedError'));
      refusal.catch(() => {}); // observed here too, so an unobserved refusal cannot fail the run
      return refusal;
    };
    const expectNoCopyClaim = (container: HTMLElement) => {
      expect(container.querySelector(NOTE)).toBeNull();
      expect(container.textContent || '').not.toMatch(/\bcopied\b/i);
    };

    let navigateSpy: MockInstance;

    beforeEach(() => {
      fixture.mockDetector.detectInstallState.mockResolvedValue('not-installed');
      navigateSpy = vi
        .spyOn(InstallationWizardModule.navigationController, 'navigateToUrl')
        .mockImplementation(() => {});
    });

    afterEach(() => {
      delete (navigator as unknown as { clipboard?: unknown }).clipboard;
      navigateSpy.mockRestore();
    });

    it.each([
      ['default props', {}],
      ['ACME & CO props', BRAND_PROPS],
    ])('(a) %s: the first render shows the return link and claims no copy', async (_label, props) => {
      const { container } = await renderSettled(<InstallationWizard {...props} />);

      expect(container.querySelector('[data-beacio-wizard-return]')).not.toBeNull();
      expectNoCopyClaim(container);
    });

    it('(a) a refused write after the tap still claims no copy', async () => {
      const writeText = setClipboard(refusedWrite);
      const { container } = await renderSettled(<InstallationWizard {...BRAND_PROPS} />);

      await act(async () => {
        fireEvent.click(screen.getByText('Start Setup'));
      });

      expect(writeText).toHaveBeenCalledTimes(1);
      expectNoCopyClaim(container);
    });

    it('(a) control: the claim appears once the write after the tap has resolved', async () => {
      const writeText = setClipboard(() => Promise.resolve());
      const { container } = await renderSettled(<InstallationWizard {...BRAND_PROPS} />);
      expectNoCopyClaim(container);

      await act(async () => {
        fireEvent.click(screen.getByText('Start Setup'));
      });

      expect(writeText).toHaveBeenCalledTimes(1);
      expect(container.querySelector(NOTE)?.textContent).toMatch(/Link also copied/);
    });

    // The note says "paste it into Safari", so the copied value must be a URL Safari
    // opens from its address bar: the page's own https URL. A custom-scheme beacio:// link does
    // not open, and link.beacio.com/return redirects to /setup-verify and drops the page.
    it('the copied link is the page URL, which Safari opens when pasted', async () => {
      const writeText = setClipboard(() => Promise.resolve());
      await renderSettled(<InstallationWizard {...BRAND_PROPS} />);

      await act(async () => {
        fireEvent.click(screen.getByText('Start Setup'));
      });

      expect(writeText).toHaveBeenCalledTimes(1);
      const copied = writeText.mock.calls[0][0];
      expect(new URL(copied).protocol).toBe('https:');
      expect(copied).toBe(window.location.href);
    });

    it.each([
      ['#006edb (default)', {}, 'rgb(0, 110, 219)'],
      ['#c8102e (ACME & CO)', BRAND_PROPS, 'rgb(200, 16, 46)'],
    ])('(b) accent %s: the return label is the accent on the sheet and clears AA', async (_label, props, accent) => {
      const { container } = await renderSettled(<InstallationWizard {...props} />);
      const link = container.querySelector('[data-beacio-wizard-return]') as HTMLElement;
      expect(link).not.toBeNull();

      const surface = surfaceBehind(link);
      expect(contrast(link.style.color, surface.style.backgroundColor)).toBeGreaterThanOrEqual(4.5);
      // A text link on the sheet itself, not a label on a fill of its own.
      expect(surface).toHaveAttribute('data-beacio-wizard-sheet');
      expect(link.style.color).toBe(accent);
    });

    // Once the write has resolved, "Link also copied" is copy the user must read, so
    // its label clears AA on the sheet behind it (#8e8e93 on #fff measured 3.26:1).
    it.each([
      ['default props', {}],
      ['ACME & CO props', BRAND_PROPS],
    ])('(c) %s: the "Link also copied" note clears AA on the sheet', async (_label, props) => {
      setClipboard(() => Promise.resolve());
      const { container } = await renderSettled(<InstallationWizard {...props} />);
      await act(async () => {
        fireEvent.click(screen.getByText('Start Setup'));
      });
      const note = container.querySelector(NOTE) as HTMLElement;
      expect(note?.textContent).toMatch(/Link also copied/);

      const surface = surfaceBehind(note);
      expect(surface).toHaveAttribute('data-beacio-wizard-sheet');
      expect(contrast(note.style.color, surface.style.backgroundColor)).toBeGreaterThanOrEqual(4.5);
    });
  });
});
