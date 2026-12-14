/**
 * The wizard's privacy heading and default privacy text come from
 * core's English pack (`EN_STRINGS` in @beacio/core/detect), the values the
 * install sheet renders, not from literals in this package. The literal default
 * had already drifted from core ("Beacio processes ..." here, "beacio
 * processes ..." there) and carried the false "ever collected or transmitted"
 * claim.
 *
 * How: @beacio/core/detect is mocked with its real exports, except that
 * `EN_STRINGS.privacySummary` and `EN_STRINGS.privacyBody` are replaced by
 * sentinel strings. T1-T3 expect the sentinels in the render, so they pass when
 * the wizard takes those two values from that module, and a literal default
 * fails them whatever its wording, including one equal to the real English text. vitest.config.mts
 * resolves the specifier to core's src/detect/index.ts, the module the wizard
 * imports. T0 checks that the test's own import of that specifier sees the
 * sentinels, so a red T1-T3 is the wizard not reading EN_STRINGS rather than a
 * mock that did not apply. A caller's non-empty `privacyBody` prop still
 * replaces the body (T3).
 *
 * Run: npm test -w packages/react-sdk -- tests/components/InstallationWizard.privacy-source.test.tsx
 */
import React from 'react';
import { EN_STRINGS } from '@beacio/core/detect';
import type * as coreDetect from '@beacio/core/detect';

import { InstallationWizard } from '../../src/components/InstallationWizard';
import { renderSettled } from '../helpers/settle';
import { installationWizardFixture } from './__testsupport__/installation-wizard';

const SENTINEL = vi.hoisted(() => ({
  summary: 'SENTINEL privacySummary 1125',
  body: 'SENTINEL privacyBody 1125',
}));

vi.mock('../../src/core/ExtensionDetector');
vi.mock('@beacio/core/detect', async (importOriginal) => {
  const actual = await importOriginal<typeof coreDetect>();
  return {
    ...actual,
    EN_STRINGS: { ...actual.EN_STRINGS, privacySummary: SENTINEL.summary, privacyBody: SENTINEL.body },
  };
});

/** Wizard text that must not render once the copy comes from core (any leftover literal). */
const REMOVED_LITERALS = [/No data collected/i, /collected or transmitted/i];

function expectNoRemovedLiteral(container: HTMLElement): void {
  for (const literal of REMOVED_LITERALS) {
    expect(container.textContent || '').not.toMatch(literal);
  }
}

describe('InstallationWizard privacy copy comes from @beacio/core/detect EN_STRINGS', () => {
  const fixture = installationWizardFixture();

  beforeEach(() => {
    fixture.mockDetector.detectInstallState.mockResolvedValue('not-installed');
  });

  it('T0 control: the mocked EN_STRINGS carries the sentinels and keeps the other real fields', () => {
    expect(EN_STRINGS.privacySummary).toBe(SENTINEL.summary);
    expect(EN_STRINGS.privacyBody).toBe(SENTINEL.body);
    expect(EN_STRINGS.howSummary).toBe('How does setup work?');
  });

  it('T1 unthemed: the <details> summary and body are EN_STRINGS.privacySummary and EN_STRINGS.privacyBody', async () => {
    const { container } = await renderSettled(<InstallationWizard />);

    const details = container.querySelector('[data-beacio-wizard-details]');
    expect(details).not.toBeNull();
    expect(details!.querySelector('summary')?.textContent).toBe(SENTINEL.summary);
    expect(details!.querySelector('p')?.textContent).toBe(SENTINEL.body);
    expectNoRemovedLiteral(container);
  });

  it('T2 themed: the visible privacy line is the summary, an em dash and the body from EN_STRINGS', async () => {
    const { container } = await renderSettled(<InstallationWizard accentColor="#c8102e" />);

    const line = container.querySelector('[data-beacio-wizard-privacy]');
    expect(line).not.toBeNull();
    expect(line!.textContent).toBe(`${SENTINEL.summary} — ${SENTINEL.body}`);
    expectNoRemovedLiteral(container);
  });

  it('T3 a non-empty privacyBody prop replaces the body; the summary still comes from EN_STRINGS', async () => {
    const { container } = await renderSettled(<InstallationWizard privacyBody="Operator privacy text" />);

    const details = container.querySelector('[data-beacio-wizard-details]');
    expect(details).not.toBeNull();
    expect(details!.querySelector('p')?.textContent).toBe('Operator privacy text');
    expect(details!.querySelector('summary')?.textContent).toBe(SENTINEL.summary);
  });
});
