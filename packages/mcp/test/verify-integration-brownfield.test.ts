import { describe, expect, it } from 'vitest';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { runVerifyIntegration } from '../src/tools/verify-integration.js';
import { migrateIn, syntheticBrownfieldFork } from './support/brownfield-app.js';

describe('local source checks', () => {
  it.each([
    'navigator.bluetooth.requestLEScan({acceptAllAdvertisements:true})',
    'const [d] = await navigator.bluetooth.getDevices(); await d.watchAdvertisements()',
    'const devices = await navigator.bluetooth.getDevices(); await devices[0].watchAdvertisements()',
    'for (const d of await navigator.bluetooth.getDevices()) await d.watchAdvertisements()',
  ])('recognizes a scan-only app without requiring a GATT chooser %#', source => {
    expect(runVerifyIntegration({ source, intent: 'nearby' })).toMatchObject({ status: 'static_only', operations: ['scan'] });
  });

  it.each(['window.beacioIOS', 'navigator.bluetooth', 'navigator.beacio'])('finds companion programs using %s', root => {
    const source = `const sync = ${root}.backgroundSync; sync.requestBackgroundConnection({deviceId, program});`;
    expect(runVerifyIntegration({ source, intent: 'programs' })).toMatchObject({
      operations: ['connection', 'programs'], status: 'static_only',
    });
    expect(runVerifyIntegration({ source: source.replace(', program', ''), intent: 'programs' }).status).toBe('issues_found');
  });

  it('requires an SDK operation and accepts a React connection hook', () => {
    const source = "import {useConnection} from '@beacio/react'; function Pair(){ const {connect} = useConnection({filters:[{name:'Tag'}]}); return <button onClick={connect}>Pair</button>; }";
    expect(runVerifyIntegration({ source, format: 'tsx', intent: 'connect' }).operations).toContain('sdk');
    for (const invalid of ["import type { Beacio } from '@beacio/core'; unrelated.requestDevice({});",
      "import { useConnection } from '@beacio/react'; unrelated.requestDevice({});",
      'const devices = await navigator.bluetooth.getDevices(); marketing.watchAdvertisements();']) {
      expect(runVerifyIntegration({ source: invalid }).findings[0].code).toBe('no_ble');
    }
  });

  it('finds a stale Safari impossibility claim in a real capability guard', () => {
    const source = "function choose(){ if(!navigator.bluetooth) { alert('Web Bluetooth is unavailable on iOS Safari'); return; } navigator.bluetooth.requestDevice({acceptAllDevices:true}); }";
    expect(runVerifyIntegration({ source }).findings[0].code).toBe('browser_message');
    expect(runVerifyIntegration({ source: source.replace('on iOS Safari', 'until you enable beacio in Safari') }).findings).toEqual([]);
  });

  it('reports the same concrete findings that migrate fixes in an existing static site', async () => {
    const root = syntheticBrownfieldFork('verify-site-');
    try {
      const check = () => runVerifyIntegration({
        mode: 'brownfield', source: readFileSync(join(root, 'js/main.js'), 'utf8'),
      });
      const before = check();
      expect(before.status).toBe('issues_found');
      expect(before.findings.map(f => f.code)).toEqual(expect.arrayContaining(['missing_grant', 'browser_message']));
      expect(before.checks[0].command).toBe('beacio check --brownfield --json');
      await migrateIn(root);
      expect(check()).toMatchObject({ status: 'static_only', findings: [] });
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('accepts a TSX chooser and distinguishes a missing requested feature', () => {
    const source = "const tap = () => navigator.bluetooth.requestDevice({filters:[{services:['battery_service']}]}); const view = <button onClick={tap}/>;";
    expect(runVerifyIntegration({ source, format: 'tsx' }).status).toBe('static_only');
    expect(runVerifyIntegration({ source, format: 'tsx', intent: 'background' }).findings[0].code).toBe('unsupported_role');
  });

  it('distinguishes a GATT peripheral call from an unrelated advertise method', () => {
    const unrelated = 'const hint = window.beacioIOS; marketing.advertise();';
    const out = runVerifyIntegration({ source: unrelated, intent: 'peripheral' });
    expect(out.operations).not.toContain('peripheral');
    expect(out.findings.map(f => f.code)).toContain('unsupported_role');
    const page = 'const phone = window.beacioIOS?.peripheral; phone.advertise({});';
    expect(runVerifyIntegration({ source: page }).operations).toContain('peripheral');
  });

  it('identifies permission checks that can consume a tap', () => {
    const source = 'async function tap(){await navigator.bluetooth.getAvailability(); await navigator.bluetooth.requestDevice({acceptAllDevices:true});}';
    expect(runVerifyIntegration({ source }).findings[0].code).toBe('activation');
    for (const beginning of ['const available = await ', 'if (!await ']) {
      const test = source.replace('await navigator.bluetooth.getAvailability();',
        beginning + 'navigator.bluetooth.getAvailability()' + (beginning.startsWith('if') ? ') return;' : ';'));
      expect(runVerifyIntegration({ source: test }).findings[0].code).toBe('activation');
    }
    expect(runVerifyIntegration({ source: source.replace('navigator.bluetooth.getAvailability', 'calendar.getAvailability') }).findings).toEqual([]);
  });

  it('treats a dynamic service as unresolved rather than an invented requirement', () => {
    const source = 'navigator.bluetooth.requestDevice({acceptAllDevices:true}); server.getPrimaryService(band.service);';
    const out = runVerifyIntegration({ source });
    expect(out.status).toBe('review');
    expect(out.findings[0].code).toBe('dynamic_service');
    expect(out.findings[0].service_uuids).toBeUndefined();
  });

  it('rejects invalid options and non-executable evidence', () => {
    for (const source of [
      "navigator.bluetooth.requestDevice({acceptAllDevices:true,filters:[{name:'x'}]});",
      'navigator.bluetooth.requestDevice({filters:[]});',
      'navigator.bluetooth.requestDevice({optionalServices:[0x180d]});',
    ]) {expect(runVerifyIntegration({ source }).findings[0].code).toBe('invalid_options');}
    for (const source of [
      '// navigator.bluetooth.requestDevice({acceptAllDevices:true})',
      'const hint = "navigator.bluetooth.requestDevice";',
      '<script type="application/json">navigator.bluetooth.requestDevice({})</script>',
    ]) {expect(runVerifyIntegration({ source }).findings[0].code).toBe('no_ble');}
  });
});
