import { page } from './app-page.js';
import { centralPage } from './central-page.js';
import { beaconPeer } from './demo-peer.js';

export { peripheralPage } from './peripheral-page.js';

const registrations = {
  backgroundSync: {
    type: 'connection',
    method: 'requestBackgroundConnection',
    label: 'Keep connected while hidden',
    stopLabel: 'Stop background connection',
    info: 'Tabs on this site share one background connection. It can persist after closing Safari. Storage is limited to one hour and 16 MB per site. Gaps can occur. Whole-night coverage needs history on the band.',
    call: `sync.requestBackgroundConnection({ deviceId: current.id })`,
  },
  notifications: {
    type: 'characteristic-notification',
    method: 'registerCharacteristicNotifications',
    label: 'Alert below 20%',
    stopLabel: 'Stop battery alerts',
    info: 'Requires Battery Level notifications. This registration can persist after closing Safari. Test actual alert delivery.',
    call: `sync.registerCharacteristicNotifications({
      deviceId: current.id, serviceUUID: '0000180f-0000-1000-8000-00805f9b34fb',
      characteristicUUID: '00002a19-0000-1000-8000-00805f9b34fb',
      condition: { decode: 'uint8', operator: 'lt', threshold: 20 },
      template: { title: 'Low battery', body: 'Check the connected device.' },
      cooldownSeconds: 60
    })`,
  },
  beacons: {
    type: 'beacon-scan',
    method: 'registerBeaconScanning',
    label: 'Alert when a matching beacon is nearby',
    stopLabel: 'Stop beacon scan',
    info: 'Matches the advertised demo service. Scanning can persist after closing Safari. Delivery may be delayed.',
    call: `sync.registerBeaconScanning({
      filters: [{ services: [target] }],
      template: { title: peer.alertTitle, body: peer.alertBody },
      cooldownSeconds: peer.cooldownSeconds
    })`,
  },
};

export function registrationPage(api: keyof typeof registrations) {
  const { type, method, label, stopLabel, info, call } = registrations[api];
  const beacon = api === 'beacons';
  const ask = api !== 'backgroundSync';
  const buttons = `<p>${info}</p>
<button id="enable"${api === 'notifications' ? ' disabled' : ''}>${label}</button>
<button id="disable">${stopLabel}</button>
<output id="result" aria-live="polite"></output>`;
  const script = `const enable = byId('enable');
const disable = byId('disable');
const report = message => { byId('result').textContent = message; };
const purpose = '${type}';
const appPath = location.pathname.endsWith('/index.html') ? location.pathname.slice(0, -'index.html'.length) : location.pathname;
const key = 'beacio.' + appPath + '.' + purpose;
let record;
let busy = false;
let stopping = false;
function canRegister() {
  const sync = window.beacioIOS?.backgroundSync;
  return typeof sync?.${method} === 'function' && typeof sync.getRegistrations === 'function'${ask ? " && typeof sync.requestPermission === 'function'" : ''};
}
function stored() {
  const item = JSON.parse(localStorage.getItem(key) || 'null');
  if (item && item.purpose === purpose && typeof item.id === 'string' && typeof item.target === 'string') return item;
}
function sameRecord(a, b) {
  return a && a.id === b.id && a.target === b.target && a.createdAt === b.createdAt;
}
function forget(saved) {
  record = null;
  try { if (sameRecord(stored(), saved)) localStorage.removeItem(key); } catch { /* Storage can be unavailable. */ }
}
// Only a connection can keep its id when its device changes. Compare the stored Unix milliseconds.
function matches(item, saved) {
  return item.type === purpose && item.id === saved.id && (purpose !== 'connection' ||
    (Number.isSafeInteger(saved.createdAt) && saved.createdAt > 0 && item.createdAt === saved.createdAt && item.rule === undefined));
}
function changed() {
  report('Registration changed or ownership uncertain. Review this site’s background settings in beacio. Check separately approved rules there.');
}
async function end(sync, saved) {
  if (!saved) return report('No matching registration found. Check background settings in beacio.');
  const found = (await sync.getRegistrations()).find(item => item.id === saved.id);
  if (!found) {
    forget(saved);
    return report('Registration no longer listed. Check background settings in beacio.');
  }
  if (!matches(found, saved)) return changed();
  try {
    const local = stored();
    if (local && !sameRecord(local, saved)) return changed();
  } catch { /* A failed store still needs rollback using the fresh listing. */ }
  // Listing and removal are separate calls. Always check the result, including after a retry.
  await found.unregister();
  const remaining = (await sync.getRegistrations()).find(item => item.id === saved.id);
  if (remaining && !matches(remaining, saved)) return changed();
  if (remaining) return report('Removal unconfirmed. Review background settings in beacio and retry Stop.');
  forget(saved);
  report(purpose === 'connection' ? 'Background registration stopped. Check separately approved rules in beacio.' : 'Background feature stopped.');
  return true;
}
async function change(action) {
  if (busy) {
    if (action === 'stop') {
      stopping = true;
      report('Stopping…');
    }
    return;
  }
  let saved;
  try { saved = record || stored(); }
  catch { return report('Storage unavailable. Use foreground features and check background settings.'); }
  if (action === 'review' && !saved) return;
  ${beacon ? '' : 'const current = device, started = session;'}
  const target = ${beacon ? 'peer.serviceUuid' : 'current?.id'};
  const sameTarget = () => ${beacon ? 'true' : 'ready && started === session && device === current && current?.gatt?.connected'};
  if (saved && target && target !== saved.target) return report('${beacon
    ? 'A different beacon filter is registered. Review the original app and background settings before changing it.'
    : 'This page has a registration for a different target. Disconnect before reviewing it.'}');
  if (action === 'start' && (enable.disabled || !sameTarget())) return report('Connect a compatible device first.');
  busy = true;
  stopping = action === 'stop';
  try {
    const sync = window.beacioIOS?.backgroundSync;
    if (window.top !== window || !window.isSecureContext || typeof sync?.getRegistrations !== 'function' ||
        (action === 'start' && (!refresh() || !canRegister()))) {
      return report('Open directly in Safari and check background settings in beacio.');
    }
    // Stop can arrive while a return check is pending. Never act on a listing begun before the tap.
    const all = stopping ? [] : await sync.getRegistrations();
    if (stopping) return await end(sync, saved);
    if (saved) {
      const found = all.find(item => item.id === saved.id);
      if (!found) return report('Registration status uncertain. Check background settings in beacio and retry Stop.');
      if (!matches(found, saved)) return changed();
      record = saved;
      return report('Already registered. Stop this registration before changing it.');
    }
    if (all.some(item => item.type === purpose)) return report('Review the existing registration first. Nothing was changed.');
    if (action === 'review' || !sameTarget() || !refresh()) return;
    ${ask ? `if (await sync.requestPermission() !== 'granted') return report('Allow notifications for beacio first.');` : ''}
    if (stopping || !sameTarget() || !refresh()) return report('Cancelled. No registration was requested.');
    const owned = await ${call};
    const fresh = { id: owned.id, purpose, target };
    if (purpose === 'connection') fresh.createdAt = owned.createdAt;
    if (!matches(owned, fresh)) return changed();
    record = fresh;
    try {
      if (stored()) return changed();
      localStorage.setItem(key, JSON.stringify(record));
      if (!sameRecord(stored(), record)) throw new Error();
    } catch {
      if (await end(sync, record)) report('Storage unavailable. Registration removed. Use foreground features.');
      return;
    }
    if (stopping || !sameTarget()) return await end(sync, record);
    report('Registered. Test the result on your phone. Use Stop to end it.');
  } catch (err) {
    report(record || saved ? 'Could not verify registration. Review background settings in beacio and retry Stop.'
      : failure(err, 'background registration') + ' Check registration status before retrying.');
  } finally {
    busy = false;
  }
}
enable.onclick = () => change('start');
disable.onclick = () => change('stop');
window.addEventListener('pageshow', () => change('review'));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') change('review');
});`;
  if (beacon) {return page('Nearby beacon alerts', buttons + '<button id="demo">Simulate a sighting</button>',
    `function supported() { return canRegister(); }
byId('demo').onclick = () => show('Simulated · Matching beacon nearby');
${script}`, { peer: beaconPeer, unavailable: 'Beacon alerts are unavailable here. Simulate a sighting to try it.' });}
  return centralPage(api === 'backgroundSync' ? 'heart-rate' : 'battery', { buttons, script });
}
