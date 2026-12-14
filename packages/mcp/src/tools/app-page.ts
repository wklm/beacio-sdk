import { peerSteps } from './demo-peer.js';
import type { DemoPeer } from './demo-peer.js';

export const SITE_ACTIVATION = 'On iPhone, tap Page Menu. On iPad in full-width Safari, tap Manage Extensions in the address bar. Choose beacio → Enable Web Bluetooth and retry.';

/** Only trusted, bundled markup and code enter a page. Device input stays in textContent. */
export function page(title: string, controls: string, script: string,
  { peer, unavailable = 'Bluetooth device selection is unavailable here.' }: { peer?: DemoPeer; unavailable?: string } = {}) {
  // Keep one editable UUID per service or characteristic in the generated file.
  const peerSetup = peer ? `const peer = ${JSON.stringify(peer)};
byId('peerService').textContent = peer.serviceUuid;
${peer.peerRole === 'central' ? "byId('peerCharacteristic').textContent = peer.characteristicUuid;\n" : ''}` : '';
  const code = `const byId = id => document.getElementById(id);
const start = byId('start');
const stop = byId('stop');
const show = text => { byId('status').textContent = text; };

function failure(err, stage) {
  if (err.message === 'Reload this page and try again.' || err.message === 'Beacio activation timed out') {
    return 'Reload this page in Safari, check that beacio is enabled for this site and try again from a fresh tap.';
  }
  if (err.name === 'NotFoundError' && err.message === 'User has not enabled Web Bluetooth for this origin.') {
    return ${JSON.stringify(SITE_ACTIVATION)};
  }
  if (err.name === 'NotFoundError' && stage === 'chooser') return 'No device selected. Tap again to choose.';
  if (err.name === 'NotFoundError') return 'Check the service and characteristic for this model.';
  if (err.name === 'SecurityError') return 'Check site permission and granted services. Try again from a tap.';
  if (err.name === 'NotAllowedError') return 'Check Bluetooth and website permissions, then try again.';
  if (err.name === 'NetworkError') return 'Check Bluetooth, power and range. Reconnect to try again.';
  if (err.name === 'InvalidStateError') return 'Not ready yet. Allow time for setup and the website pass check, then try again.';
  if (err.name !== 'NotSupportedError') return 'Could not complete ' + stage + '. Check support and try again.';
  return 'Check support for this operation. For iOS extras check the website pass, platform and companion app.';
}

function refresh() {
  const missing = !supported();
  const standalone = navigator.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches === true;
  const outside = window.top !== window || !window.isSecureContext;
  byId('setup').hidden = !missing || outside || standalone;
  byId('help').textContent = outside ? 'Open the HTTPS link in its own tab. On iPhone or iPad, use Safari.'
    : !missing ? '' : standalone ? 'Open this link in Safari, outside the Home Screen web app.'
    : ${JSON.stringify(unavailable)} + ' On iPhone or iPad, allow beacio on this site in Safari and try again.';
  return !outside && !missing;
}
window.addEventListener('pageshow', refresh);
document.addEventListener('visibilitychange', refresh);
${peerSetup}${script}
refresh();`;
  const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
:root { color-scheme:light dark; font: 1.1rem/1.5 system-ui }
main { margin: 8vh auto; max-width:32rem; padding: 1rem; overflow-wrap:anywhere }
button,input,select { font:inherit; padding:.7rem; max-width:100%; box-sizing:border-box; margin:.2rem 0 }
label,output { display:block; margin:.9rem 0 }${peer ? '\ncode { display:block; font-size:.8rem; -webkit-user-select:all; user-select:all }' : ''}
</style>
<main>
<h1>${title}</h1>
<p id="help" aria-live="polite"></p>
<a id="setup" href="https://beacio.com/setup" target="_blank" rel="noopener noreferrer" hidden>Set up beacio in Safari on iPhone or iPad</a>
${controls}
<output id="status" aria-live="polite"></output>${peer ? `\n${peerSteps(peer, true)}` : ''}
</main>
<script type="module">
${code}
</script>
</html>`;
  return { code, html, ...(peer ? { peer_test: peer } : {}) };
}
