/**
 * (P8bc): type-level fence on BeacioConfig, checked by the package's
 * `typecheck` (tests/tsconfig.json includes tests/). Each `@ts-expect-error`
 * fails the typecheck if the line it guards ever compiles.
 */
import React from 'react';
import { expectTypeOf } from 'vitest';
import { BeacioProvider } from '../../src/core/BeacioProvider';
import type { BeacioConfig } from '../../src/types';

describe('BeacioConfig type', () => {
  it('installPrompt is an optional boolean', () => {
    expectTypeOf<BeacioConfig['installPrompt']>().toEqualTypeOf<boolean | undefined>();
  });

  it('has no apiKey', () => {
    expectTypeOf<'apiKey' extends keyof BeacioConfig ? true : false>().toEqualTypeOf<false>();
  });

  it('rejects apiKey and a non-boolean installPrompt at compile time', () => {
    const elements = [
      // @ts-expect-error -- apiKey was removed: an excess property on the config.
      <BeacioProvider key="a" config={{ apiKey: 'x' }}>{null}</BeacioProvider>,
      // @ts-expect-error -- installPrompt is a boolean, not a string.
      <BeacioProvider key="b" config={{ installPrompt: 'yes' }}>{null}</BeacioProvider>,
      <BeacioProvider key="c" config={{ installPrompt: true, operatorName: 'FitTracker' }}>{null}</BeacioProvider>,
    ];
    expect(elements).toHaveLength(3);
  });
});
