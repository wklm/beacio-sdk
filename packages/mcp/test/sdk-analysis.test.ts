import { describe, expect, it } from 'vitest';
import { diagnostic } from '../src/errors.js';
import { curtainPage } from '../src/tools/curtain-page.js';
import { runPatchExistingApp } from '../src/tools/patch-existing-app.js';
import { runVerifyIntegration } from '../src/tools/verify-integration.js';

const core = "import { Beacio as Radio } from '@beacio/core'; const ble = new Radio();";
const device = core + '\nconst d = await ble.requestDevice({acceptAllDevices: true});\nawait d.connect();';
const grant = device.replace('acceptAllDevices: true', "filters: [{ services: ['battery_service'] }]");
const react = "import { useCharacteristic as characteristic, useConnection as connect } from '@beacio/react';";
const hooks = react + `
const { device: selected } = connect({optionalServices: ['battery_service']});
const { write: update, read } = characteristic(selected, 'battery_service', 'battery_level');`;
const ask = "confirm('Send this command?')";
const battery = '0000180f-0000-1000-8000-00805f9b34fb';

describe('bindings for Core and React GATT operations', () => {
  it.each(['write', 'writeAuto', 'writeLarge', 'writeFragmented', 'writeWithoutResponse'])(
    'checks consent for an SDK %s on the selected device', method => {
      const source = grant + `\nconst selected = d;\nawait selected?.${method}('180f', '2a19', payload);`;
      expect(runVerifyIntegration({ source })).toMatchObject({
        status: 'review', operations: ['sdk'], findings: [{ code: 'unguarded_write', line: 5 }],
      });
      expect(runVerifyIntegration({ source: source.replace('await selected', 'if (' + ask + ') await selected') }))
        .toMatchObject({ status: 'static_only', findings: [] });
    });

  it('checks a dynamic third-party service and an unconfirmed SDK write independently', () => {
    const source = device + '\nawait d.write(service, write, plugOffBytes);';
    const report = runVerifyIntegration({ source });
    expect(report.status).toBe('review');
    expect(report.findings.map(issue => issue.code).sort()).toEqual(['dynamic_service', 'unguarded_write']);
    expect(JSON.stringify(report)).not.toContain('plugOffBytes');
  });

  it('distinguishes constant and interpolated service strings without evaluating the template', () => {
    const source = grant + '\nawait d.read(`battery_service`, `battery_level`);\nawait d.read(`vendor-${suffix}`, char);';
    expect(runVerifyIntegration({ source })).toMatchObject({
      status: 'review', findings: [{ code: 'dynamic_service', line: 5 }],
    });
  });

  it('does not attach another device’s SDK writes to the raw curtain protocol', () => {
    const source = curtainPage('switchbot-curtain').code + '\n' + grant + "\nawait d.write('180f', '2a19', payload);";
    expect(runVerifyIntegration({ source })).toMatchObject({
      status: 'review', findings: [{ code: 'unguarded_write' }],
    });
    expect(runVerifyIntegration({ source: source.replace('await d.write', 'if (' + ask + ') await d.write') }))
      .toMatchObject({ status: 'static_only', findings: [] });
  });

  it.each(['read', 'subscribe', 'subscribeAsync', 'notifications', 'onCharacteristicOverflow'])(
    'reviews the unproven service used by %s without silently widening SDK grants', method => {
      const action = `\nawait d.${method}('battery_service', 'battery_level');`;
      expect(runVerifyIntegration({ source: device + action })).toMatchObject({
        status: 'review', operations: ['sdk'], findings: [{ code: 'ambiguous', line: 4, service_uuids: [battery] }],
      });
      expect(runVerifyIntegration({ source: grant + action })).toMatchObject({ status: 'static_only', findings: [] });
      expect(runPatchExistingApp({ entry_js: device + action, js_path: 'app.ts' }).files_to_edit).toEqual([]);
    });

  it('checks each SDK chooser separately and does not apply its grants to raw code', () => {
    const source = grant + `
const x = await ble.requestDevice({acceptAllDevices: true});
const chosen = x;
await d.read('180f', '2a19');
await chosen.read('180f', '2a19');
await navigator.bluetooth.requestDevice({ acceptAllDevices:true, optionalServices:[0x180f] });`;
    expect(runVerifyIntegration({ source })).toMatchObject({
      status: 'review', findings: [{ code: 'ambiguous', line: 7, service_uuids: [battery] }],
    });
    expect(runPatchExistingApp({ entry_js: source, js_path: 'app.js' }).files_to_edit).toEqual([]);
  });

  it.each([
    hooks + '\nawait update(payload);',
    hooks + '\nconst send = update; await send(payload);',
    hooks + "\nawait characteristic(selected, '180f', '2a19').writeWithoutResponse(bytes);",
    react + `\nfunction App(){
      const session = connect({ filters:[{services:['180f']}] });
      const channel = characteristic(session.device, '180f', char);
      return <button onClick={() => channel.write(bytes)}>Send</button>;
    }`,
  ])('checks actual writes from the React hook including aliases %#', source => {
    expect(runVerifyIntegration({ source, format: 'tsx' })).toMatchObject({
      status: 'review', operations: ['sdk'], findings: [{ code: 'unguarded_write' }],
    });
  });

  it('reviews a callback with a dynamic service but preserves an independent guard', () => {
    const source = hooks.replace("'battery_service', 'battery_level'", 'service, writeUUID') + '\nif (' + ask + ') await update(payload);';
    expect(runVerifyIntegration({ source })).toMatchObject({ status: 'review', findings: [{ code: 'dynamic_service' }] });
  });

  it.each([
    device + '\nfunction unrelated(d) { d.write(bytes); }',
    device + '\nlet chosen = d; chosen = storage; chosen.write(data);',
    device + "\nconst raw = d.raw; raw.write(blob);",
    hooks + '\nfunction save(update) { update(bytes); }',
    hooks + '\nconst storage = { write(){} }; storage.write(bytes);',
    hooks + '\nconst { write } = cache; write(bytes);',
    hooks + '\nawait read();',
    hooks + '\nif (' + ask + ') await update(payload);',
  ])('ignores unrelated writes and shadowed callbacks %#', source => {
    expect(runVerifyIntegration({ source })).toMatchObject({ status: 'static_only', findings: [] });
  });

  it.each([
    device + "\nawait d.read('1812', '2a19');",
    core + "\nawait ble.requestDevice({ optionalServices: [configured, '1812'] });",
    hooks + "\ncharacteristic(selected, '1812', '2a19').read();",
    core + "\nble.registerServices(['1812', other]); await ble.requestDevice();",
    "import { Beacio } from '@beacio/core'; const ble = new Beacio({defaultOptionalServices: ['1812']}); await ble.requestDevice();",
    core + "\nconst excluded = '1812' as const; await ble.requestDevice({ optionalServices: [excluded] });",
  ])('reports an explicit excluded SDK service %#', source => {
    expect(runVerifyIntegration({ source })).toMatchObject({ status: 'issues_found', findings: [{ code: 'blocked_service' }] });
  });

  it('checks one excluded declaration once even when reused by many picker calls', () => {
    const source = core + "\nconst optionalServices = ['1812'] as const;\n"
      + 'await ble.requestDevice({optionalServices});\n'.repeat(40);
    const report = runVerifyIntegration({ source });
    expect(report).toMatchObject({ status: 'issues_found', findings: [{ code: 'blocked_service', line: 2 }] });
    expect(report.truncated).toBeUndefined();
  });

  it('keeps unused SDK registry settings separate from another instance’s picker', () => {
    const source = grant + "\nconst unused = new Radio({defaultOptionalServices: ['1812']}); unused.registerServices(['1812']);";
    expect(runVerifyIntegration({ source })).toMatchObject({ status: 'static_only', findings: [] });
  });

  it.each([
    grant + "\nawait d.read('battery_service', 'serial_number_string');",
    hooks + "\nawait characteristic(selected, '180f', '2a25').read();",
  ])('checks excluded characteristics using SDK normalization %#', source => {
    expect(runVerifyIntegration({ source })).toMatchObject({ status: 'issues_found', findings: [{ code: 'blocked_characteristic' }] });
    expect(diagnostic('blocked_characteristic').retry).toBe('never');
  });
});
