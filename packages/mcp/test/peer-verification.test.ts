import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { cliResult } from '../src/cli/result.js';
import { runVerifyIntegration, verifyOutput } from '../src/tools/verify-integration.js';

const source = 'const phone = window.beacioIOS?.peripheral; phone.advertise({});';
const directions = {
  read: { receiver: 'central', evidence: 'expected_bytes' },
  write: { receiver: 'phone', evidence: 'expected_bytes' },
  writeWithoutResponse: { receiver: 'phone', evidence: 'expected_bytes' },
  notify: { receiver: 'subscribed_central', evidence: 'expected_bytes' },
  indicate: { receiver: 'subscribed_central', evidence: 'expected_bytes' },
};

it('distinguishes requested directions from completed tests, including without a snippet', () => {
  const checklist = runVerifyIntegration({ intent: 'peripheral' });
  expect(checklist).toMatchObject({
    status: 'checklist', operations: [],
    peripheral_checks: {
      status: 'not_run', when_requested: directions,
      stop: {
        advertising: expect.stringMatching(/inactive.*after disconnect.*scan/i),
        exchange: expect.stringMatching(/sends.*incoming/i),
        peer: expect.stringMatching(/unsubscribe.*disconnect/i),
      },
    },
  });
  expect(checklist.pass_criteria).toMatch(/each requested.*expected bytes.*receiv/i);
  expect(runVerifyIntegration({ source })).toMatchObject({
    status: 'static_only', operations: ['peripheral'], peripheral_checks: checklist.peripheral_checks,
  });
  const unrelated = 'marketing.advertise({});';
  expect(runVerifyIntegration({ source: unrelated })).not.toHaveProperty('peripheral_checks');
  expect(runVerifyIntegration({ source: unrelated, intent: 'peripheral' })).toMatchObject({
    status: 'issues_found', peripheral_checks: checklist.peripheral_checks,
  });
});

it('rejects a claim of delivery, reversed roles and subscription alone as notification evidence', () => {
  const report = runVerifyIntegration({ source });
  const plan = report.peripheral_checks;
  expect(verifyOutput.parse(report)).toEqual(report);
  for (const invalid of [
    { ...plan, status: 'verified' },
    { ...plan, when_requested: { ...directions, read: directions.write, write: directions.read } },
    { ...plan, when_requested: { ...directions, notify: { ...directions.notify, evidence: 'subscribed' } } },
    { ...plan, when_requested: { ...directions, indicate: { ...directions.indicate, evidence: 'sent' } } },
    { ...plan, when_requested: { ...directions, writeWithoutResponse: undefined } },
    { ...plan, stop: { ...plan?.stop, peer: undefined } },
    { ...plan, stop: { ...plan?.stop, exchange: '' } },
  ]) {
    expect(verifyOutput.safeParse({ ...report, peripheral_checks: invalid }).success).toBe(false);
  }
});

it.each([
  source,
  'const p = window.beacioIOS.peripheral; await p.addService(service); await p.startAdvertising({serviceUUIDs:[service.uuid]});',
])('keeps the CLI and MCP checks aligned without advancing a missing or unlinked role %#', async snippet => {
  const root = mkdtempSync(join(tmpdir(), 'beacio-peer-'));
  const cwd = vi.spyOn(process, 'cwd').mockImplementation(() => root);
  const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected request'));
  try {
    const report = runVerifyIntegration({ source: snippet, intent: 'peripheral' });
    expect(report).toMatchObject({
      status: 'static_only', operations: ['peripheral'], findings: [],
      peripheral_checks: { status: 'not_run', when_requested: directions },
    });
    const { peripheral_checks } = report;
    writeFileSync(join(root, 'index.html'), '<script>navigator.bluetooth.requestDevice({acceptAllDevices:true});</script>');
    expect(await cliResult('check', [])).not.toHaveProperty('peripheral_checks');
    expect(await cliResult('check', ['--intent', 'peripheral'])).toMatchObject({
      ok: false, hardwareVerified: false, status: 'issues_found', peripheral_checks,
      next: { action: 'review_guide' },
    });
    writeFileSync(join(root, 'service.js'), snippet);
    expect(await cliResult('check', [])).toMatchObject({
      ok: true, hardwareVerified: false, status: 'review', peripheral_checks, operations: ['central'],
      next: { action: 'review_findings' },
    });
    writeFileSync(join(root, 'index.html'), '<script type="module" src="service.js"></script>');
    expect(await cliResult('check', [])).toMatchObject({
      ok: true, hardwareVerified: false, status: 'static_only', peripheral_checks, operations: ['peripheral'],
      next: { action: 'review_build' },
    });
    expect(network).not.toHaveBeenCalled();
  } finally {
    cwd.mockRestore();
    network.mockRestore();
    rmSync(root, { recursive: true, force: true });
  }
});
