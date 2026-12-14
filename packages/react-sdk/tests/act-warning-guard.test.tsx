import type { Mock } from 'vitest';
import React, { useState } from 'react';
import { act, render, screen } from '@testing-library/react';
import { recordActWarning, takeActWarnings } from './helpers/act-warnings';

// This test holds the suite-wide act() guard wired in tests/setup.ts. If React
// renames its warning, or setup.ts stops installing recordActWarning as
// console.error's implementation, the guard would pass everything silently;
// this test fails instead.
const outsideAct = new Map<string, (label: string) => void>();
function LateUpdate() {
  const [label, setLabel] = useState('initial');
  outsideAct.set('setLabel', setLabel);
  return <span>{label}</span>;
}

describe('act() warning guard (tests/setup.ts)', () => {
  it('records the warning React logs for an update outside act()', async () => {
    render(<LateUpdate />);
    // Deliberately outside act(). React logs the warning when it SCHEDULES the
    // update, so it is recorded synchronously here; no timer or poll is involved.
    outsideAct.get('setLabel')?.('late');

    // Consume the warning so setup.ts's afterEach does not fail this test.
    const warnings = takeActWarnings();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/An update to LateUpdate inside a test was not wrapped in act\(\.\.\.\)/);

    // Commit the scheduled update inside act() so nothing outlives the test,
    // and confirm it was a real update.
    await act(async () => {});
    expect(screen.getByText('late')).toBeInTheDocument();
    expect(takeActWarnings()).toEqual([]);
  });

  it('records act() warnings logged through console.error with format arguments', () => {
    console.error('An update to %s inside a test was not wrapped in act(...).', 'Probe');
    console.error('an unrelated error', new Error('not an act warning'));
    expect(takeActWarnings()).toEqual(['An update to Probe inside a test was not wrapped in act(...).']);
  });

  // vi.spyOn(console, 'error') returns the suite's own mock, so a spy could
  // otherwise switch the guard off, and a later clearAllMocks() would erase the
  // evidence. Switching it off at all fails the test, and still reports what
  // was logged.
  it('fails a test that replaced the recorder, even if it re-armed it and cleared the mocks', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    console.error('An update to %s inside a test was not wrapped in act(...).', 'Swallowed');
    spy.mockImplementation(recordActWarning);
    vi.clearAllMocks();
    expect(() => takeActWarnings()).toThrow(/switched off console\.error's act\(\) recorder \(console\.error\.mockImplementation\(\)\)/);
  });

  it('reports act() warnings a replaced implementation swallowed, from the call history', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    console.error('An update to %s inside a test was not wrapped in act(...).', 'Swallowed');
    expect(() => takeActWarnings()).toThrow(/An update to Swallowed inside a test was not wrapped in act/);
    (console.error as Mock).mockImplementation(recordActWarning);
  });

  it('fails a test that removed the recorder (mockRestore)', () => {
    vi.spyOn(console, 'error').mockRestore();
    expect(() => takeActWarnings()).toThrow(/console\.error\.mockRestore\(\)/);
    (console.error as Mock).mockImplementation(recordActWarning);
  });

  it('fails a test that reassigned console.error', () => {
    const suiteMock = console.error;
    console.error = vi.fn();
    expect(() => takeActWarnings()).toThrow(/reassigning console\.error/);
    console.error = suiteMock;
  });
});
