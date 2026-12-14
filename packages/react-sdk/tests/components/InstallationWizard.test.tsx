import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import * as InstallationWizardModule from '../../src/components/InstallationWizard';

import { renderSettled } from '../helpers/settle';
import { installationWizardFixture } from './__testsupport__/installation-wizard';

const { InstallationWizard } = InstallationWizardModule;
vi.mock('../../src/core/ExtensionDetector');

describe("InstallationWizard", () => {
  const fixture = installationWizardFixture();

describe('Checking state', () => {
    it('should render null while checking', async () => {
      fixture.mockDetector.detectInstallState.mockImplementation(() => new Promise(() => {})); // Never resolves
      
      const { container } = render(<InstallationWizard />);
      
      // Component returns null during checking
      expect(container.innerHTML).toBe('');
    });
  });

describe('Extension installed state', () => {
    it('should render null when extension is detected', async () => {
      fixture.mockDetector.detectInstallState.mockResolvedValue('active');
      
      const { container } = await renderSettled(<InstallationWizard />);
      
      expect(container.innerHTML).toBe('');
    });

    it('should call onComplete callback when extension is installed', async () => {
      fixture.mockDetector.detectInstallState.mockResolvedValue('active');
      const onComplete = vi.fn();
      
      await renderSettled(<InstallationWizard onComplete={onComplete} />);
      
      expect(onComplete).toHaveBeenCalled();
    });

    it('should not show any UI when installed', async () => {
      fixture.mockDetector.detectInstallState.mockResolvedValue('active');
      
      const { container } = await renderSettled(<InstallationWizard />);
      
      expect(container.innerHTML).toBe('');
      
      expect(screen.queryByText('Bluetooth Required')).not.toBeInTheDocument();
      expect(screen.queryByText('Start Setup')).not.toBeInTheDocument();
    });
  });

describe('Extension not installed state', () => {
    beforeEach(() => {
      fixture.mockDetector.detectInstallState.mockResolvedValue('not-installed');
    });

    it('should show Bluetooth Required title', async () => {
      await renderSettled(<InstallationWizard />);
      
      expect(screen.getByText('Bluetooth Required')).toBeInTheDocument();
    });

    it('should show the install button', async () => {
      await renderSettled(<InstallationWizard />);
      
      expect(screen.getByText('Start Setup')).toBeInTheDocument();
    });

    it('should show the dismiss button', async () => {
      await renderSettled(<InstallationWizard />);
      
      expect(screen.getByText('Not now')).toBeInTheDocument();
    });

    it('should show the privacy disclosure', async () => {
      await renderSettled(<InstallationWizard />);
      
      // (2026-11-03): the heading is the accurate reassurance.
      expect(screen.getByText('Privacy: Bluetooth data stays on your device')).toBeInTheDocument();
    });

    it('should not render a "How does this work?" disclosure or claim a per-site grant', async () => {
      const { container } = await renderSettled(<InstallationWizard />);

      expect(screen.getByText('Bluetooth Required')).toBeInTheDocument();
      expect(screen.queryByText('How does this work?')).toBeNull();
      const disclosures = Array.from(container.querySelectorAll('[data-beacio-wizard-details]'));
      expect(disclosures.map((d) => d.querySelector('summary')?.textContent)).toEqual([
        'Privacy: Bluetooth data stays on your device',
      ]);
      // No part of the wizard (step 5 included) claims a per-site grant. textContent also
      // catches a sentence split across elements, which queryByText would miss.
      expect(container.textContent).not.toMatch(/allow this site/i);
    });

    it('should navigate to the canonical setup page when install button is clicked', async () => {
      const navigateSpy = vi
        .spyOn(InstallationWizardModule.navigationController, 'navigateToUrl')
        .mockImplementation(() => {});

      await renderSettled(<InstallationWizard />);

      const button = screen.getByText('Start Setup');
      fireEvent.click(button);

      expect(navigateSpy).toHaveBeenCalledWith('https://beacio.com/setup');
    });

    it('should use custom appStoreUrl when provided', async () => {
      const navigateSpy = vi
        .spyOn(InstallationWizardModule.navigationController, 'navigateToUrl')
        .mockImplementation(() => {});

      const customUrl = 'https://apps.apple.com/app/custom/id1234567890';
      await renderSettled(<InstallationWizard appStoreUrl={customUrl} />);
      
      const button = screen.getByText('Start Setup');
      fireEvent.click(button);

      expect(navigateSpy).toHaveBeenCalledWith(customUrl);
    });

    it('should not call onComplete when extension is not installed', async () => {
      const onComplete = vi.fn();
      
      await renderSettled(<InstallationWizard onComplete={onComplete} />);
      
      expect(screen.getByText('Bluetooth Required')).toBeInTheDocument();
      
      expect(onComplete).not.toHaveBeenCalled();
    });

    it('should dismiss when Not now is clicked', async () => {
      const { container } = await renderSettled(<InstallationWizard />);
      
      expect(screen.getByText('Not now')).toBeInTheDocument();

      fireEvent.click(screen.getByText('Not now'));
      
      // Component should render null after dismiss
      expect(container.innerHTML).toBe('');
    });

    it('should save dismiss timestamp to localStorage', async () => {
      await renderSettled(<InstallationWizard />);
      
      expect(screen.getByText('Not now')).toBeInTheDocument();

      fireEvent.click(screen.getByText('Not now'));
      
      expect(fixture.localStorageMock.setItem).toHaveBeenCalledWith(
        'beacio_dismiss_until',
        expect.any(String)
      );
    });
  });

describe('Props handling', () => {
    it('should apply custom className', async () => {
      fixture.mockDetector.detectInstallState.mockResolvedValue('not-installed');
      const className = 'custom-wizard';
      
      const { container } = await renderSettled(<InstallationWizard className={className} />);
      
      expect(screen.getByText('Bluetooth Required')).toBeInTheDocument();

      expect(container.querySelector(`.${className}`)).toBeInTheDocument();
    });

    it('should use operatorName in description text', async () => {
      fixture.mockDetector.detectInstallState.mockResolvedValue('not-installed');

      const { container } = await renderSettled(<InstallationWizard operatorName="MyApp" />);

      expect(screen.getByText('Bluetooth Required')).toBeInTheDocument();

      // operatorName now appears in the body AND the REQ-PRD-03 return affordance;
      // scope to the description body to keep this assertion's original intent.
      const body = container.querySelector('[data-beacio-wizard-body]');
      expect(body?.textContent).toMatch(/MyApp/);
    });

    // SDK-01: an operatorName containing '&' (e.g. an integrator named ACME & CO) must
    // surface in the DEFAULT body copy as a single, unescaped ampersand. The
    // earlier esc() helper HTML-entity-encoded the string and React then escaped
    // the entities a second time, so the literal "ACME &amp; CO" was shown.
    it('should not double-escape "&" in the default body (ACME & CO)', async () => {
      fixture.mockDetector.detectInstallState.mockResolvedValue('not-installed');

      const { container } = await renderSettled(<InstallationWizard operatorName="ACME & CO" />);

      expect(screen.getByText('Bluetooth Required')).toBeInTheDocument();

      const body = container.querySelector('[data-beacio-wizard-body]');
      // The rendered text node carries the literal, once-decoded ampersand.
      expect(body?.textContent).toContain('ACME & CO');
      // ...and never the double-encoded form.
      expect(body?.textContent).not.toContain('ACME &amp; CO');
      // The serialized HTML must contain exactly one entity-encoded '&' for this
      // name (React's single escaping), never the double-encoded '&amp;amp;'.
      expect(body?.innerHTML).toContain('ACME &amp; CO');
      expect(body?.innerHTML).not.toContain('&amp;amp;');
    });

    it('should handle undefined onComplete', async () => {
      fixture.mockDetector.detectInstallState.mockResolvedValue('active');
      
      // Should not throw when onComplete is undefined, through the 'active'
      // detection that would call it.
      const { container } = await renderSettled(<InstallationWizard />);
      expect(container.innerHTML).toBe('');
    });

    it('should handle undefined className', async () => {
      fixture.mockDetector.detectInstallState.mockResolvedValue('not-installed');
      
      await renderSettled(<InstallationWizard className={undefined} />);
      
      expect(screen.getByText('Bluetooth Required')).toBeInTheDocument();
    });
  });

describe('Error handling', () => {
    it('should handle detection errors gracefully', async () => {
      fixture.mockDetector.detectInstallState.mockRejectedValue(new Error('Detection failed'));
      
      // Component should handle error internally — shows not-installed state
      await renderSettled(<InstallationWizard />);
      
      expect(screen.getByText('Bluetooth Required')).toBeInTheDocument();
    });
  });

describe('Extension ready event', () => {
    it('should call onComplete when extension:ready event fires', async () => {
      fixture.mockDetector.detectInstallState.mockResolvedValue('not-installed');
      const onComplete = vi.fn();
      
      await renderSettled(<InstallationWizard onComplete={onComplete} />);
      
      expect(screen.getByText('Bluetooth Required')).toBeInTheDocument();

      // Simulate extension becoming ready
      act(() => {
        window.dispatchEvent(new Event('beacio:extension:ready'));
      });

      expect(onComplete).toHaveBeenCalled();
    });
  });

describe('REQ-PRD-03: iOS-26 enable + grant copy parity (web ↔ react)', () => {
    beforeEach(() => {
      fixture.mockDetector.detectInstallState.mockResolvedValue('not-installed');
    });

    it('AC2: names the per-origin grant by its destination (Safari\'s extension settings → every website)', async () => {
      const { container } = await renderSettled(<InstallationWizard />);

      expect(screen.getByText('Bluetooth Required')).toBeInTheDocument();

      const text = (container.textContent || '').replaceAll(/\s+/g, ' ');
      // The same sentence banner.test.ts AC1 pins on the web sheet (that is what "parity" means
      // here), written out so this stays an independent check of the rendered copy. Since
      // 2026-11-12: one wording on iPhone, iPad and Mac names the grant's
      // destination, Safari's extension settings, and describes no route (no Page Menu).
      expect(text).toContain("In Safari's extension settings, allow beacio on every website.");
      expect(text).not.toMatch(/Page Menu|address bar|\baA\b/);
      // The enable step (turn the extension on) is also named.
      expect(text).toContain("Turn on beacio in Safari's extension settings.");
    });

    it('AC3: names the first-scan Bluetooth permission step with its "why"', async () => {
      const { container } = await renderSettled(<InstallationWizard />);

      expect(screen.getByText('Bluetooth Required')).toBeInTheDocument();

      const text = (container.textContent || '').replaceAll(/\s+/g, ' ');
      expect(text).toMatch(/allow Bluetooth|tap Allow/i);
    });

    it('AC4: renders a VISIBLE return affordance whose href derives from beacio_return', async () => {
      const origin = 'https://app.example.com/connect?session=abc';
      fixture.localStorageMock.setItem(
        'beacio_return',
        JSON.stringify({ url: origin, timestamp: Date.now() })
      );

      const { container } = await renderSettled(<InstallationWizard />);

      expect(screen.getByText('Bluetooth Required')).toBeInTheDocument();

      const returnLink = container.querySelector('a[href]') as HTMLAnchorElement | null;
      expect(returnLink).not.toBeNull();
      expect(returnLink!.getAttribute('href')).toContain('app.example.com');
      expect((returnLink!.textContent || '').trim().length).toBeGreaterThan(0);
    });
  });

describe('Re-detection behavior', () => {
    it('should only check once on mount', async () => {
      fixture.mockDetector.detectInstallState.mockResolvedValue('not-installed');
      
      const { rerender } = await renderSettled(<InstallationWizard />);
      
      expect(screen.getByText('Bluetooth Required')).toBeInTheDocument();
      
      expect(fixture.mockDetector.detectInstallState).toHaveBeenCalledTimes(1);
      
      // Re-render with same props
      rerender(<InstallationWizard />);
      
      // detect is called per mount via useEffect, but rerender doesn't remount
      // The constructor is called each render (not ideal, but matches current impl)
      expect(fixture.mockDetector.detectInstallState).toHaveBeenCalledTimes(1);
    });
  });

describe('Async behavior', () => {
    it('should handle slow detection', async () => {
      let resolveDetection: (value: 'not-installed' | 'installed-inactive' | 'active') => void;
      const detectionPromise = new Promise<'not-installed' | 'installed-inactive' | 'active'>((resolve) => {
        resolveDetection = resolve;
      });
      
      fixture.mockDetector.detectInstallState.mockReturnValue(detectionPromise);
      
      const { container } = render(<InstallationWizard />);
      
      // Should render null while checking
      expect(container.innerHTML).toBe('');
      
      // Resolve detection as not installed
      await act(async () => {
        resolveDetection!('not-installed');
      });
      
      // Should show not-installed state
      expect(screen.getByText('Bluetooth Required')).toBeInTheDocument();
    });

    it('should handle rapid unmounting during detection', () => {
      fixture.mockDetector.detectInstallState.mockImplementation(() => new Promise(() => {})); // Never resolves
      
      const { unmount } = render(<InstallationWizard />);
      
      // Should not throw when unmounting during detection
      expect(() => unmount()).not.toThrow();
    });

    it('should show finish setup CTA when extension is installed but inactive', async () => {
      fixture.mockDetector.detectInstallState.mockResolvedValue('installed-inactive');

      await renderSettled(<InstallationWizard />);

      expect(screen.getByText('Finish Safari Setup')).toBeInTheDocument();
    });
  });
});
