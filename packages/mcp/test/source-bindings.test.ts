import { describe, expect, it } from 'vitest';
import { runVerifyIntegration } from '../src/tools/verify-integration.js';
import { runPatchExistingApp } from '../src/tools/patch-existing-app.js';

const hooks = "import { useScan as useNearby, useBluetooth as useRadio } from '@beacio/react'; ";
const chooser = 'navigator.bluetooth.requestDevice({acceptAllDevices: true})';
const saved = 'const devices = await navigator.bluetooth.getDevices(); ';
const sdkSaved = "import {Beacio} from '@beacio/core'; const devices = await new Beacio().getDevices(); ";

describe('BLE source bindings', () => {
  it.each([
    'const [d] = await navigator.bluetooth.getDevices(); if (d?.gatt) await d.gatt.connect()',
    'const devices = await navigator.bluetooth.getDevices(); await devices[0]?.gatt?.connect()',
    'for (const d of await navigator.bluetooth.getDevices()) await d.gatt.connect()',
    'const [d] = await navigator.bluetooth.getDevices(); const gatt = d.gatt; await gatt.connect()',
    saved + 'const selected = devices.find(d => d.id === savedId); if (selected) await selected.gatt.connect()',
    'await (await navigator.bluetooth.getDevices()).find(matches)?.gatt?.connect()',
    sdkSaved + 'await devices.find(d => d.id === savedId)?.raw.gatt.connect()',
  ])('recognizes a returning central without inventing a chooser %#', source => {
    for (const intent of ['connect', 'lock-screen'] as const) {
      expect(runVerifyIntegration({ source, intent })).toMatchObject({
        status: 'review', operations: ['central'], findings: [{ code: 'existing_grant', severity: 'review' }],
      });
    }
    expect(runVerifyIntegration({ source, intent: 'background' }).status).toBe('issues_found');
    expect(runPatchExistingApp({ entry_js: source, js_path: 'client.js' }).files_to_edit).toEqual([]);
  });

  it.each([
    "import {Beacio} from '@beacio/core'; const [d] = await new Beacio().getDevices(); d.connect()",
    "import {Beacio} from '@beacio/core'; const [d] = await new Beacio().getDevices(); if (d) await d.connectWithRetry()",
    sdkSaved + 'const selected = devices.find(d => d.id === savedId); await selected?.connectWithRetry({maxAttempts: 2})',
    hooks + 'const {getDevices} = useRadio(); const [d] = await getDevices(); d?.connect()',
    hooks + 'const devices = await useRadio().getDevices(); await devices.find(matches)?.connectWithRetry()',
  ])('recognizes a returning SDK connection %#', source => {
    expect(runVerifyIntegration({ source, intent: 'connect' })).toMatchObject({
      status: 'review', operations: ['sdk'], findings: [{ code: 'existing_grant' }],
    });
    expect(runVerifyIntegration({ source, intent: 'background' }).status).toBe('issues_found');
    expect(runPatchExistingApp({ entry_js: source, js_path: 'client.js' }).files_to_edit).toEqual([]);
  });

  it.each([
    'await navigator.bluetooth.getDevices()',
    'const devices = navigator.bluetooth.getDevices(); devices[0].gatt.connect()',
    'const [d] = await navigator.bluetooth.getDevices(); function show(d) { d.gatt.connect() }',
    'const [d] = await navigator.bluetooth.getDevices(); marketing.connect()',
    'const [d] = await navigator.bluetooth.getDevices(); d.connect()',
    'const [d] = await window.beacioIOS.getDevices(); d.gatt.connect()',
    'let [d] = await navigator.bluetooth.getDevices(); d = unrelated; d.gatt.connect()',
    "import {Beacio} from '@beacio/core'; const [d] = await new Beacio().getDevices(); d.gatt.connect()",
    saved + 'await devices.find(matches)?.gatt.connectWithRetry()',
    saved + 'await devices.find(matches)?.connectWithRetry()',
    saved + 'await devices.findIndex(matches)?.gatt.connect()',
    saved + 'await devices.find()?.gatt.connect()',
    saved + 'await devices.find("id")?.gatt.connect()',
    saved + 'await devices[method](matches)?.gatt.connect()',
    saved + 'function choose(devices) { devices.find(matches)?.gatt.connect() }',
    'const devices = navigator.bluetooth.getDevices(); devices.find(matches)?.gatt.connect()',
    'let devices = await navigator.bluetooth.getDevices(); devices = unrelated; devices.find(matches)?.gatt.connect()',
    sdkSaved + 'const d = devices.find(matches); function choose(d) { d.connectWithRetry() }',
    sdkSaved + 'let d = devices.find(matches); d = unrelated; await d.connectWithRetry()',
    sdkSaved + 'await devices.find(matches)?.raw.connectWithRetry()',
    sdkSaved + 'await calendar.find(matches)?.connectWithRetry()',
  ])('requires a valid connection on a previously granted device %#', source => {
    expect(runVerifyIntegration({ source, intent: 'connect' })).toMatchObject({
      status: 'issues_found', operations: [], findings: [{ code: 'no_ble' }, { code: 'unsupported_role' }],
    });
  });

  it.each([
    'const [d] = await navigator.bluetooth.getDevices(); const server = await d.gatt.connect();',
    saved + 'const server = await devices.find(matches)?.gatt.connect();',
    sdkSaved + 'const d = devices.find(matches); await d.connectWithRetry(); const server = d.raw.gatt;',
  ])('keeps service checks on a returning central without widening grants %#', source => {
    const check = (id: string) => runVerifyIntegration({ source: source + ' await server.getPrimaryService(' + id + ');' });
    expect(check('0x180f')).toMatchObject({
      status: 'review', findings: [{ code: 'existing_grant', service_uuids: ['0000180f-0000-1000-8000-00805f9b34fb'] }],
    });
    expect(check('0x1812')).toMatchObject({ status: 'issues_found', findings: [{ code: 'blocked_service' }] });
    expect(check('deviceService')).toMatchObject({ status: 'review', findings: [{ code: 'dynamic_service' }] });
  });

  it('does not add the saved device’s service to an unrelated chooser', () => {
    const source = saved + 'const server = await devices.find(matches)?.gatt.connect();'
      + 'await server.getPrimaryService(0x180f); button.onclick = () => ' + chooser;
    expect(runPatchExistingApp({ entry_js: source, js_path: 'client.js' })).toMatchObject({
      files_to_edit: [], findings: [{ code: 'ambiguous', severity: 'review' }],
    });
  });

  it.each([
    'const bt = navigator.bluetooth; button.onclick = () => bt.requestDevice({acceptAllDevices:true})',
    'const { bluetooth } = navigator; bluetooth.requestDevice({acceptAllDevices:true})',
    'const { bluetooth: radio } = window.navigator; radio?.requestDevice({acceptAllDevices:true})',
    'const radio = navigator.beacio; radio.requestDevice({acceptAllDevices:true})',
  ])('recognizes a resolved central alias %#', source => {
    expect(runVerifyIntegration({ source, intent: 'connect' })).toMatchObject({
      operations: ['central'], findings: [], status: 'static_only',
    });
  });

  it.each([
    'window.beacioIOS.requestLEScan({acceptAllAdvertisements:true})',
    'const phone = window.beacioIOS; const d = await phone.requestDevice({}); d.watchAdvertisements()',
    'const [d] = await window.beacioIOS.getDevices(); d.watchAdvertisements()',
    'function fake(navigator){ navigator.bluetooth.requestDevice({acceptAllDevices:true}); }',
    'const bt = navigator.bluetooth; function fake(bt){ bt.requestDevice({acceptAllDevices:true}); }',
    'let bt = navigator.bluetooth; bt = other; bt.requestDevice({acceptAllDevices:true});',
  ])('rejects invalid namespace or shadowed chooser and scan operations %#', source => {
    expect(runVerifyIntegration({ source }).operations).toEqual([]);
  });

  it.each([
    ['api.requestDevice({})', ['sdk']],
    ['const {requestDevice: choose} = api; const d = await choose({}); d.watchAdvertisements()', ['sdk', 'scan']],
    ['api.requestLEScan({filters})', ['scan']],
    ['const {requestLEScan: scan} = api; scan()', ['scan']],
    ['api.core.peripheral.advertise({})', ['peripheral']],
    ['api.peripheral.advertise({})', []],
    ['api.ble.requestLEScan({})', []],
  ] as const)('uses the actual provider API %#', (body, operations) => {
    const source = "import {useBeacio as useProvider} from '@beacio/react'; const api = useProvider(); " + body;
    expect(runVerifyIntegration({ source }).operations).toEqual([...operations]);
  });

  it.each([
    'window.beacioIOS.peripheral.startAdvertising({services:[service]})',
    'globalThis.beacioIOS?.peripheral?.startAdvertising?.({services:[service]})',
    'const {peripheral: peer} = navigator.beacio; peer["startAdvertising"]({services:[service]})',
  ])('recognizes startAdvertising on a resolved peripheral manager %#', source => {
    expect(runVerifyIntegration({ source, intent: 'peripheral' })).toMatchObject({
      operations: ['peripheral'], findings: [], status: 'static_only', peripheral_checks: { status: 'not_run' },
    });
  });

  it.each([
    'const p = window.beacioIOS.peripheral; p.addService(service); marketing.startAdvertising({})',
    'function show(window) { window.beacioIOS.peripheral.startAdvertising({}); }',
    'const p = window.beacioIOS.peripheral; function show(p) { p.startAdvertising({}); }',
    'const p = window.beacioIOS.peripheral; { const p = marketing; p.startAdvertising({}); }',
    'let p = window.beacioIOS.peripheral; p = marketing; p.startAdvertising({})',
    'const {startAdvertising} = window.beacioIOS.peripheral; startAdvertising({})',
    'navigator.bluetooth.peripheral.startAdvertising({})',
    'navigator.bluetooth.peripheral.advertise({})',
    'const phone = navigator.bluetooth?.peripheral; phone?.advertise({})',
    'const {peripheral: peer} = navigator.bluetooth; peer.advertise({})',
    'const bt = navigator.bluetooth; bt["peripheral"]?.advertise({})',
    'function show(window) { window.beacioIOS.peripheral.advertise({}); }',
    'const peer = navigator.beacio.peripheral; function show(peer) { peer.advertise({}); }',
    'let peer = navigator.beacio.peripheral; peer = marketing; peer.advertise({})',
    'function first(){ const peer = window.beacioIOS.peripheral; } function second(){ peer.advertise({}); }',
  ])('does not credit an unavailable or unrelated advertiser %#', source => {
    const out = runVerifyIntegration({ source, intent: 'peripheral' });
    expect(out.operations).not.toContain('peripheral');
    expect(out.findings.map(f => f.code)).toEqual(['no_ble', 'unsupported_role']);
  });

  it.each(['window.beacioIOS', 'globalThis.beacioIOS', 'navigator.beacio', 'useRadio()'])(
    'accepts both managers on %s', root => {
      const source = hooks + 'const api = ' + root
        + '; const {peripheral: peer, backgroundSync: bg} = api; peer?.advertise({}); bg.requestBackgroundConnection({deviceId});';
      expect(runVerifyIntegration({ source, intent: 'peripheral' })).toMatchObject({
        operations: ['peripheral', 'connection'], status: 'static_only',
      });
    });

  it('accepts backgroundSync on the standard facade and independent local aliases', () => {
    const source = 'function monitor() { const {backgroundSync: api} = navigator.bluetooth; api.registerBeaconScanning({}); }'
      + 'function show() { const api = marketing; api.advertise({}); }';
    expect(runVerifyIntegration({ source }).operations).toEqual(['beacons']);
  });

  it.each([
    ['navigator.bluetooth.backgroundSync.connect({deviceId})', 'programs', ['connection']],
    ['navigator.beacio.backgroundSync?.scan(options)', 'nearby', ['beacons']],
    ['navigator.bluetooth.requestLEScan(options)', 'beacons', ['scan']],
    ['const [d] = await navigator.bluetooth.getDevices(); d.gatt.connect()', 'background', ['central']],
  ] as const)('keeps foreground and background operations distinct %#', (source, intent, operations) => {
    const report = runVerifyIntegration({ source, intent });
    expect(report.operations).toEqual(operations);
    expect(report.findings.map(issue => issue.code)).toContain('unsupported_role');
  });

  it.each([
    'const sync = window.beacioIOS.backgroundSync; function show(sync) { sync.connect({deviceId, program}); }',
    'function show(navigator) { navigator.beacio.backgroundSync.scan(options); }',
    'let sync = window.beacioIOS.backgroundSync; sync = marketing; sync.subscribe(options)',
    'const {connect} = window.beacioIOS.backgroundSync; connect(options)',
    'const sync = navigator.bluetooth.backgroundSync; sync.list(); marketing.scan(options); ads.subscribe(options)',
    'const p = window.beacioIOS.peripheral; p.scan(options); p.connect(options); p.subscribe(options)',
    "import {useBackgroundSync} from '@beacio/react'; const hook = useBackgroundSync(); hook.connect(options); hook.subscribe(options); hook.scan(options)",
  ])('ignores background aliases on the wrong receiver or without a receiver %#', source => {
    expect(runVerifyIntegration({ source })).toMatchObject({
      operations: [], findings: [{ code: 'no_ble' }],
    });
  });

  it.each([
    'const d = await ' + chooser + '; d.watchAdvertisements()',
    '(await ' + chooser + ').watchAdvertisements()',
    'const device = await ' + chooser + '; const selected = device; await selected?.watchAdvertisements()',
  ])('recognizes watching a device returned by a chooser %#', source => {
    const out = runVerifyIntegration({ source, intent: 'nearby' });
    expect(out.status).toBe('static_only');
    expect([...out.operations].sort()).toEqual(['central', 'scan']);
  });

  it.each([
    'const d = ' + chooser + '; d.watchAdvertisements()',
    'const d = await ' + chooser + '; function poll(d) { d.watchAdvertisements(); }',
    'let d = await ' + chooser + '; d = unrelated; d.watchAdvertisements()',
    'const d = await marketing.requestDevice({}); d.watchAdvertisements()',
  ])('requires a granted device for watchAdvertisements %#', source => {
    const out = runVerifyIntegration({ source, intent: 'nearby' });
    expect(out.operations).not.toContain('scan');
    expect(out.findings.map(f => f.code)).toContain('unsupported_role');
  });

  it.each([
    'useNearby().start({})',
    'const scan = useNearby(); scan.start()',
    'const {start: begin} = useNearby(); const view = <button onClick={() => begin()}/>;',
    'const {start} = useNearby(); start({filters})',
    'const scan = useNearby(); const {start} = scan; start()',
  ])('recognizes only foreground scanning via the React hook %#', body => {
    const source = hooks + body;
    expect(runVerifyIntegration({ source, format: 'tsx', intent: 'nearby' })).toMatchObject({
      operations: ['scan'], status: 'static_only',
    });
    expect(runVerifyIntegration({ source, format: 'tsx', intent: 'connect' }).status).toBe('issues_found');
  });

  it.each([
    'useRadio().requestDevice()',
    'const api = useRadio(); await api.requestDevice(options)',
    'const {requestDevice: choose} = useRadio(); await choose()',
    'const {requestDevice} = useRadio(); const view = <button onClick={() => requestDevice()}/>;',
  ])('recognizes a React chooser without applying raw Web Bluetooth grants %#', body => {
    expect(runVerifyIntegration({ source: hooks + body, format: 'tsx', intent: 'connect' })).toMatchObject({
      operations: ['sdk'], findings: [], status: 'static_only',
    });
  });

  it('recognizes a granted SDK handle from React and a core instance', () => {
    for (const source of [
      hooks + 'const {requestDevice: choose} = useRadio(); const d = await choose(); d?.watchAdvertisements()',
      "import {Beacio as Radio} from '@beacio/core'; const api = new Radio(); const d = await api.requestDevice(); d.watchAdvertisements()",
    ]) {
      expect(runVerifyIntegration({ source, intent: 'nearby' }).operations).toEqual(['sdk', 'scan']);
    }
  });

  it.each([
    ['useSync().requestBackgroundConnection(opts)', ['connection']],
    ['const {requestBackgroundConnection: keep} = useSync(); keep({deviceId, program})', ['connection', 'programs']],
    ['const api = useSync(); api.registerCharacteristicNotifications(opts)', ['notifications']],
    ['const {registerBeaconScanning: alerts} = useSync(); alerts(opts)', ['beacons']],
    ['const {registerBeaconScanning} = useSync(); registerBeaconScanning(opts)', ['beacons']],
  ] as const)('checks the actual React background operation %#', (body, expected) => {
    const source = "import {useBackgroundSync as useSync} from '@beacio/react'; " + body;
    expect(runVerifyIntegration({ source }).operations).toEqual(expected);
  });

  it.each([
    'useBackgroundSync().declareProgram({})',
    'const {registerBeaconScanning} = useBackgroundSync(); other.registerBeaconScanning()',
    'const {requestBackgroundConnection: keep} = useBackgroundSync(); function show(keep) {keep({program});}',
    'const api = useBackgroundSync(); api.requestPermission(); api.list();',
  ])('does not credit a missing, unused or shadowed background callback %#', body => {
    const source = "import {useBackgroundSync} from '@beacio/react'; " + body;
    expect(runVerifyIntegration({ source }).findings.map(f => f.code)).toEqual(['no_ble']);
  });

  it.each([
    hooks + 'const scan = useNearby(); scan.stop(); useRadio().isAvailable',
    hooks + 'const {start} = useNearby(); function launch(start){start();}',
    hooks + 'function toggle(useRadio){useRadio().requestDevice();}',
    hooks + 'const api = useRadio(); { const api = mock; api.requestDevice(); }',
    hooks + 'const scan = useNearby(); calendar.start(); unrelated.requestDevice()',
    hooks + 'const {requestDevice: choose} = useRadio();',
    "import {type useScan, type useBluetooth} from '@beacio/react'; useScan().start(); useBluetooth().requestDevice()",
    "import {useScan, useBluetooth} from 'another-lib'; useScan().start(); useBluetooth().requestDevice()",
  ])('ignores inactive, shadowed or unrelated hooks %#', source => {
    const out = runVerifyIntegration({ source, format: 'tsx' });
    expect(out.operations).toEqual([]);
    expect(out.findings.map(f => f.code)).toEqual(['no_ble']);
  });
});
