import excluded from '../data/excluded-services.json' with { type: 'json' };
import { finderControls, finderRead } from './device-library.js';
import { page } from './app-page.js';

export type CentralProfile = 'heart-rate' | 'battery' | 'cgm' | 'custom';

const title = {
  'heart-rate': 'Live heart rate',
  battery: 'Battery level',
  cgm: 'CGM packet monitor',
  custom: 'Find my device',
};

const service = { 'heart-rate': '0x180d', battery: '0x180f', cgm: '0x181f' };

const customChoice = `const listed = known.value === 'listed';
    const uuid = (listed ? '' : known.value || field.value).trim().toLowerCase().replace(/^0x(?=(?:[0-9a-f]{4}|[0-9a-f]{8})$)/, '');
    const short = /^(?:[0-9a-f]{4}|[0-9a-f]{8})$/.test(uuid);
    if (uuid && !short && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(uuid)) {
      show('Enter a documented 4, 8 or 36 character service UUID, or leave it blank to find a device.');
      return;
    }
    const full = short ? uuid.padStart(8, '0') + '-0000-1000-8000-00805f9b34fb' : uuid;
    if (${JSON.stringify(excluded)}.includes(full)) {
      show('This service is restricted by Web Bluetooth. Use the vendor’s supported route.');
      return;
    }
    const wanted = short ? parseInt(uuid, 16) : uuid;
    const grants = listed ? [...services.keys()] : uuid ? [wanted] : [];
    lockChoice(true);`;

const selectionOnly = `if (!grants.length) {
      show('Device selected locally. Choose a service above or check the listed services, then select again. Look for the model’s BLE guide. Broadcast-only devices need an advertisement scan. Keep identifiers and packet logs private.');
      return;
    }`;

const onHeartRate = `function onValue(event) {
      if (run !== session) return;
      const data = event.target.value;
      if (!data || data.byteLength < 2) return show('Incomplete reading');
      const flags = data.getUint8(0);
      const wide = flags & 1;
      const end = (wide ? 3 : 2) + (flags & 8 ? 2 : 0);
      const remaining = data.byteLength - end;
      if (remaining < 0 || (flags & 16 ? remaining < 2 || remaining % 2 : remaining !== 0)) {
        return show('Incomplete reading');
      }
      const bpm = wide ? data.getUint16(1, true) : data.getUint8(1);
      const delay = Math.max(0, performance.now() - event.timeStamp);
      show('Last reading · ' + bpm + ' bpm' + (delay >= 1000 ? ' · delayed ' + Math.round(delay / 1000) + ' s' : ''));
    }`;

function subscribe(hr: boolean): string {
  return `const characteristic = await service.getCharacteristic(${hr ? '0x2a37' : '0x2aa7'});
    if (run !== session) return;
    ${hr ? onHeartRate : `function onValue(event) {
      if (run !== session) return;
      show('Received ' + (event.target.value?.byteLength ?? 0) + ' bytes. No clinical interpretation.');
    }`}
    function gap(event) {
      if (run !== session) return;
      byId('gap').textContent = 'Data gap. Reported loss count ' + (event.detail?.lostCount ?? 'unknown');
    }
    characteristic.addEventListener('characteristicvaluechanged', onValue);
    characteristic.addEventListener('beacio:overflow', gap);
    cleanup = () => {
      characteristic.removeEventListener('characteristicvaluechanged', onValue);
      characteristic.removeEventListener('beacio:overflow', gap);
    };
    show('Connected. Waiting for readings…');
    await characteristic.startNotifications();`;
}

function inspect(profile: CentralProfile, alerts: boolean) {
  switch (profile) {
    case 'custom': return finderRead;
    case 'battery': return `const characteristic = await service.getCharacteristic(0x2a19);
    if (run !== session) return;
    const value = await characteristic.readValue();
    if (run !== session) return;
    const level = value.byteLength === 1 ? value.getUint8(0) : 255;
    show(level <= 100 ? level + '%' : 'Invalid battery level');
    ${alerts ? `enable.disabled = level > 100 || characteristic.properties?.notify !== true;
    if (enable.disabled) report('Battery alerts require a notifying Battery Level. Check readings manually.');` : ''}`;
    default: return subscribe(profile === 'heart-rate');
  }
}

export function centralPage(profile: CentralProfile, extra?: { buttons: string; script: string }) {
  const custom = profile === 'custom';
  const finder = custom ? finderControls() : undefined;
  const alerts = !!extra && profile === 'battery';
  const sample = {
    'heart-rate': '72 bpm', battery: '81%', custom: 'Service and two characteristics', cgm: '6-byte packet',
  }[profile];
  const controls = `${finder?.fields ?? ''}
<button id="start">${custom ? 'Find my device' : 'Connect'}</button>
<button id="stop" disabled>Disconnect</button>
<button id="sample">Try sample</button>
<p id="gap"></p>
${extra?.buttons ?? ''}`;

  return page(title[profile], controls, `function supported() { return typeof navigator.bluetooth?.requestDevice === 'function'; }
${finder?.setup ?? ''}
let device;
let cleanup;
let session = 0;
let onDisconnect;
let ready = false;
function release() {
  ++session;
  if (onDisconnect) device?.removeEventListener('gattserverdisconnected', onDisconnect);
  onDisconnect = null;
  cleanup?.();
  cleanup = null;
  device = null;
  ready = false;
  ${custom ? 'lockChoice(false);' : ''}
  ${alerts ? 'enable.disabled = true;' : ''}
  start.disabled = false;
  stop.disabled = true;
  byId('gap').textContent = '';
  byId('sample').disabled = false;
}
function disconnected() {
  release();
  show('Disconnected. Tap again to start a new session.');
}
function disconnect() {
  const current = device;
  release();
  show(current ? 'Disconnected. ${extra ? 'Use the separate Stop button to end background work.' : 'Tap again to start a new session.'}'
    : 'Selection ended. Tap again to choose a device.');
  current?.gatt?.disconnect();
}
stop.onclick = disconnect;
window.addEventListener('pagehide', () => {
  if (start.disabled) disconnect();
});
byId('sample').onclick = () => show('Simulated · ${sample}');
start.onclick = async () => {
  if (!refresh() || start.disabled) return;
  start.disabled = true;
  byId('sample').disabled = true;
  const run = ++session;
  let stage = 'chooser';
  try {
    ${custom ? customChoice : ''}
    const selected = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true, optionalServices: ${custom ? 'grants' : `[${service[profile]}]`}
    });
    if (run !== session) return;
    ${custom ? selectionOnly : ''}
    stage = 'connection';
    device = selected;
    onDisconnect = () => { if (run === session) disconnected(); };
    device.addEventListener('gattserverdisconnected', onDisconnect);
    stop.disabled = false;
    show('Connecting…');
    const server = await selected.gatt.connect();
    if (run !== session) {
      const reused = device === selected || device?.gatt === selected.gatt || device?.gatt === server ||
        (selected.id && device?.id === selected.id);
      if (!reused && server.connected) selected.gatt.disconnect();
      return;
    }
    stage = 'service discovery';
    ${custom ? '' : `const service = await server.getPrimaryService(${service[profile]});
    if (run !== session) return;
    stage = 'reading';`}
    ${inspect(profile, alerts)}
    if (run === session) {
      if (!server.connected) disconnected();
      else ready = true;
    }
  } catch (err) {
    if (run !== session) return;
    if (device) disconnect();
    show(failure(err, stage));
  } finally {
    if (run === session && !device) release();
  }
};
${extra?.script ?? ''}`);
}
