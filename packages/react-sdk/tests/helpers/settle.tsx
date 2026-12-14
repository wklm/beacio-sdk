import type { ReactElement } from 'react';
import { act, render, renderHook } from '@testing-library/react';
import type { RenderHookOptions, RenderHookResult, RenderOptions, RenderResult } from '@testing-library/react';

// Settle async effects INSIDE act(), with no wall-clock wait.
//
// The provider, the wizard and the hooks start async work in mount effects
// (getAvailability(), detectInstallState(), getRegistrations(), ...). In these
// tests every such call is a Vitest mock that settles through microtasks. A bare
// render() closes its act() scope before those promises settle, so the
// follow-up setState escapes act(): React logs "not wrapped in act(...)" and
// the test only sees the update if RTL's waitFor polls after it lands, i.e. it
// races waitFor's 50 ms interval and 1000 ms deadline (the act-flake class).
//
// An async act() scope does not return until React's act queue is drained:
// it flushes queued work, yields a macrotask so pending promise callbacks run,
// and repeats until nothing new was queued. Every mocked promise settles in
// that drain and every resulting update is committed inside act(). Ordering is
// by the event loop, not by a clock, so a starved worker cannot lose the race.
// This is the pattern a later change introduced as connectAndSettle() for useConnection.
//
// These helpers do not cover real timers (setTimeout); drive those with
// Vitest fake timers inside act().

/** Drain every pending React update and mocked promise inside an async act() scope. */
export async function settle(): Promise<void> {
  await act(async () => {});
}

/** render() inside an async act() scope, so mount effects and the mocked promises they await have settled on return. */
export async function renderSettled(ui: ReactElement, options?: RenderOptions): Promise<RenderResult> {
  let rendered!: RenderResult;
  await act(async () => {
    rendered = render(ui, options);
  });
  return rendered;
}

/** renderHook() inside an async act() scope, so mount effects and the mocked promises they await have settled on return. */
export async function renderHookSettled<Result, Props>(
  callback: (initialProps: Props) => Result,
  options?: RenderHookOptions<Props>,
): Promise<RenderHookResult<Result, Props>> {
  let rendered!: RenderHookResult<Result, Props>;
  await act(async () => {
    rendered = renderHook(callback, options);
  });
  return rendered;
}
