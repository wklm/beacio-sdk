import { page } from './app-page.js';

export function scanPage() {
  return page('Nearby broadcasts', `<p>Count BLE advertisements locally while this tab is visible. No connection or device history.</p>
<button id="start">Scan nearby</button>
<button id="stop" disabled>Stop scan</button>
<button id="sample">Try sample</button>`, `function supported() { return typeof navigator.bluetooth?.requestLEScan === 'function'; }
let scan;
let session = 0;
let count = 0;
function heard() {
  if (scan?.active) show('Advertisements received · ' + ++count);
}
function end() {
  ++session;
  navigator.bluetooth?.removeEventListener('advertisementreceived', heard);
  scan?.stop();
  scan = null;
  start.disabled = false;
  stop.disabled = true;
  byId('sample').disabled = false;
  show('Scan stopped. Tap to start again.');
}
start.onclick = async () => {
  if (!refresh() || start.disabled) return;
  const run = ++session;
  start.disabled = true;
  stop.disabled = false;
  byId('sample').disabled = true;
  count = 0;
  try {
    const handle = await navigator.bluetooth.requestLEScan({ acceptAllAdvertisements: true, keepRepeatedDevices: true });
    if (session !== run) return handle.stop();
    scan = handle;
    if (!scan.active) return end();
    navigator.bluetooth.addEventListener('advertisementreceived', heard);
    show('Listening for nearby BLE broadcasts…');
  } catch (error) {
    if (run !== session) return;
    end();
    show(failure(error, 'foreground scan'));
  }
};
stop.onclick = end;
byId('sample').onclick = () => show('Simulated · 2 advertisements received');
document.addEventListener('visibilitychange', () => {
  if (!stop.disabled && document.visibilityState !== 'visible') end();
});`, { unavailable: 'Nearby scanning is unavailable here. Try the sample.' });
}
