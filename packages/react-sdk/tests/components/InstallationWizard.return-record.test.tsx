/**
 * P8r: the wizard keeps `beacio_return` through @beacio/core/detect's
 * saveReturnContext() / getReturnContext(), not a copy of the key and format of its own. So the
 * record it writes is core's ({ url, returnLink, timestamp }), it never asks for persistent
 * storage, and it is removed once the extension is active: by core's initBeacio
 * (packages/core/tests/detect/return-context-lifecycle.test.ts), and by the wizard itself through
 * core's forgetReturnContext(), so an app with `installPrompt` off (no initBeacio) removes it too.
 * What the wizard shows and where
 * it navigates are unchanged: the return link is the saved url, the tap goes to the setup page.
 */
import React from 'react';
import type { MockInstance } from 'vitest';
import { screen, fireEvent, act } from '@testing-library/react';
import { SETUP_URL } from '@beacio/core';
import * as InstallationWizardModule from '../../src/components/InstallationWizard';

import { renderSettled } from '../helpers/settle';
import { installationWizardFixture } from './__testsupport__/installation-wizard';

const { InstallationWizard } = InstallationWizardModule;
vi.mock('../../src/core/ExtensionDetector');

/** The persisted key, spelled out — never imported, so a rename REDs here. */
const RETURN_KEY = 'beacio_return';

describe('InstallationWizard keeps beacio_return through core', () => {
  const fixture = installationWizardFixture();
  let navigateSpy: MockInstance;
  const persistCalls: Array<unknown> = [];

  beforeEach(() => {
    fixture.mockDetector.detectInstallState.mockResolvedValue('not-installed');
    navigateSpy = vi
      .spyOn(InstallationWizardModule.navigationController, 'navigateToUrl')
      .mockImplementation(() => {});
    persistCalls.length = 0;
    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: { persist: async () => (persistCalls.push(1), true) },
    });
  });

  afterEach(() => {
    navigateSpy.mockRestore();
  });

  const tap = async () => {
    await act(async () => {
      fireEvent.click(screen.getByText('Start Setup'));
    });
  };

  it('the tap writes core’s record (with the return link), asks for no persistent storage, and goes to setup', async () => {
    await renderSettled(<InstallationWizard />);
    await tap();

    const raw = fixture.localStorageMock.getItem(RETURN_KEY);
    const saved = JSON.parse(raw ?? 'null') as { url?: unknown; returnLink?: unknown; timestamp?: unknown };
    expect(saved.url).toBe(window.location.href);
    expect(saved.returnLink).toEqual(expect.stringContaining('link.beacio.com/return'));
    expect(typeof saved.timestamp).toBe('number');
    expect(persistCalls).toEqual([]);
    expect(navigateSpy).toHaveBeenCalledWith(SETUP_URL);
  });

  it('the return link is the saved url', async () => {
    fixture.localStorageMock.setItem(
      RETURN_KEY,
      JSON.stringify({ url: 'https://acme.example/connect?session=abc', timestamp: 1 }),
    );
    const { container } = await renderSettled(<InstallationWizard />);
    const link = container.querySelector('[data-beacio-wizard-return]');
    expect(link?.getAttribute('href')).toBe('https://acme.example/connect?session=abc');
  });

  it('a storage that throws on the write is tolerated: the tap still goes to setup', async () => {
    // clearAllMocks keeps an implementation, so the throwing one is undone here for later arms.
    const write = fixture.localStorageMock.setItem.getMockImplementation();
    if (!write) {throw new Error('the fixture’s setItem has no implementation to restore');}
    fixture.localStorageMock.setItem.mockImplementation(() => {
      throw new DOMException('denied', 'QuotaExceededError');
    });
    try {
      await renderSettled(<InstallationWizard />);
      await tap();
      expect(fixture.localStorageMock.getItem(RETURN_KEY)).toBeNull();
      expect(navigateSpy).toHaveBeenCalledWith(SETUP_URL);
    } finally {
      fixture.localStorageMock.setItem.mockImplementation(write);
    }
  });

  // installPrompt off: nothing here runs initBeacio, so only the wizard can end the record.
  it('installPrompt off: the record the tap wrote is gone once the extension becomes active (ready event)', async () => {
    await renderSettled(<InstallationWizard />);
    await tap();
    expect(fixture.localStorageMock.getItem(RETURN_KEY)).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new Event('beacio:extension:ready'));
    });
    expect(fixture.localStorageMock.getItem(RETURN_KEY)).toBeNull();
  });

  it('installPrompt off: mounting with the extension already active removes an old record', async () => {
    fixture.localStorageMock.setItem(RETURN_KEY, JSON.stringify({ url: 'https://acme.example/old' }));
    fixture.mockDetector.detectInstallState.mockResolvedValue('active');
    await renderSettled(<InstallationWizard />);
    expect(fixture.localStorageMock.getItem(RETURN_KEY)).toBeNull();
  });
});
