import { page } from './app-page.js';
import { chatPeer } from './demo-peer.js';

export function peripheralPage() {
  return page('Let a peer connect', `<p>This demo advertises a custom service and accepts public test messages. Keep private data out.</p>
<button id="start">Start advertising</button>
<button id="stop" disabled>Stop advertising</button>
<button id="send" disabled>Send hello</button>
<button id="demo">Simulate a peer</button>
<output id="incoming" aria-live="polite"></output>
<output id="subscription" aria-live="polite"></output>`, `function supported() {
  const p = window.beacioIOS?.peripheral;
  return ['addService', 'advertise', 'send', 'stopAdvertising'].every(k => typeof p?.[k] === 'function');
}
const { serviceUuid, characteristicUuid } = peer;
const send = byId('send');
const incoming = byId('incoming'), subscription = byId('subscription');
const alreadyActive = 'Already advertising. Review the current session in beacio first.';
let added, session;
byId('demo').onclick = () => {
  incoming.textContent = '';
  show('Simulated peer · Hello');
};
function matches({ serviceUuid: service, characteristicUuid: target }) {
  return typeof service === 'string' && service.toLowerCase() === serviceUuid.toLowerCase() &&
    typeof target === 'string' && target.toLowerCase() === characteristicUuid.toLowerCase();
}
function readMessage({ offset, value, decodeError }) {
  if ((offset ?? 0) !== 0 || decodeError || !ArrayBuffer.isView(value) || typeof value.getUint8 !== 'function' ||
      value.byteLength > 80) return 'Unreadable message';
  if (!value.byteLength) return 'Peer · empty message';
  try {
    return 'Peer · ' + new TextDecoder('utf-8', { fatal: true }).decode(value);
  } catch { return 'Unreadable message'; }
}
function startFailure(error, adding) {
  const stage = adding ? 'Service setup failed. ' : 'Advertising failed. ';
  const message = error?.message, name = error?.name;
  if (adding && typeof message === 'string' && /already registered/i.test(message)) {
    return 'Service already registered. Confirm advertising has stopped before trying a new Safari tab.';
  }
  if (message === 'Reload this page and try again.' || message === 'Beacio activation timed out' ||
      (name === 'NotFoundError' && message === 'User has not enabled Web Bluetooth for this origin.') ||
      ['InvalidStateError', 'SecurityError', 'NotAllowedError'].includes(name)) {
    return stage + failure(error, 'advertising');
  }
  return stage + 'Check Bluetooth and the website pass. Open beacio, return to this Safari tab and tap Start advertising again.' +
    (adding ? ' If setup still fails, confirm advertising has stopped before trying a new Safari tab.' : '');
}
function sendStatus(result) {
  // queued can describe an older update. Acceptance alone can mean a local value change.
  if (result?.accepted === false) return 'Not accepted. Check the subscription before trying again.';
  if (result?.accepted === true) {
    if (result.sent === true) return 'Submitted. Verify hello on the central.';
    if (result.subscriberCount === 0) return 'No subscriber reported. Have the central resubscribe, then tap Send hello again.';
    if (result.sent === false && result.queued === true &&
        Number.isSafeInteger(result.subscriberCount) && result.subscriberCount > 0) {
      return 'Queued. Wait and verify hello on the central.';
    }
  }
  return 'Submission unconfirmed. Check the central before trying again.';
}
function controls() {
  start.disabled = byId('demo').disabled = !!session;
  stop.disabled = !session;
  send.disabled = !session?.active || session.sending;
}
// A central may write or subscribe before advertise resolves. A write says nothing about notifications.
function observePeer(s) {
  // The state event can precede the reply, which may never arrive.
  s.p.onadvertisingstatechange = () => {
    if (session !== s) return;
    if (s.cancelled) return stopRadio(s);
    if (!s.opening && !s.p.advertising) finish(s, 'Advertising ended.');
  };
  function relevant(detail) {
    return session === s && !s.cancelled && (s.opening || (s.active && s.p.advertising)) && detail && matches(detail);
  }
  s.p.onwriterequest = ({ detail }) => {
    if (!relevant(detail)) return;
    const text = readMessage(detail);
    if (s.opening) s.earlyWrite = text;
    else incoming.textContent = text;
  };
  s.p.onsubscriptionchange = ({ detail }) => {
    if (!relevant(detail)) return;
    const count = detail.subscriberCount;
    if (Number.isSafeInteger(count) && count >= 0) {
      subscription.textContent = 'Subscribers reported · ' + count;
    } else if (count === undefined && typeof detail.subscribed === 'boolean') {
      subscription.textContent = detail.subscribed ? 'Subscription reported.' : 'Unsubscribe reported.';
    }
  };
}
function clearPeer(s) {
  s.active = false;
  if (s.requested) s.p.onwriterequest = s.p.onsubscriptionchange = null;
  s.earlyWrite = incoming.textContent = subscription.textContent = '';
}
function finish(s, message) {
  if (session !== s) return;
  clearPeer(s);
  if (s.requested) s.p.onadvertisingstatechange = null;
  session = null;
  controls();
  show(message);
}
function reportStop(s) {
  if (s.opening || s.stops) {
    show('Controls off. Advertising unconfirmed. Check beacio before reloading. Retry Stop if still advertising.');
  } else {
    finish(s, 'Advertising stopped. A peer may still be connected.');
  }
}
async function stopRadio(s, manual = false) {
  if (session !== s) return;
  if (!s.requested) return show(s.p.advertising ? alreadyActive : 'Start cancelled. Waiting for service setup.');
  if (!s.p.advertising) return reportStop(s);
  if (s.stops && !manual) return;
  if (s.stops >= 2) return show('Stop unconfirmed. Verify advertising in beacio before reloading.');
  s.stops++;
  show('Stop requested. Check beacio. Retry Stop if still advertising.');
  let failed = false;
  try { await s.p.stopAdvertising(); }
  catch { failed = true; }
  s.stops--;
  if (session !== s) return;
  if (s.p.advertising) return show(failed ? 'Stop failed. Try Stop again.' : 'Still advertising. Try Stop again.');
  reportStop(s);
}
start.onclick = async () => {
  if (!refresh() || session) return;
  const p = window.beacioIOS.peripheral;
  if (p.advertising) return show(alreadyActive);
  const s = session = { p, opening: true, requested: false, cancelled: false, stops: 0, active: false, sending: false };
  incoming.textContent = '';
  subscription.textContent = 'Waiting for a subscription report.';
  controls();
  show('Starting…');
  let failureMessage;
  try {
    if (added !== p) {
      await p.addService({
        uuid: serviceUuid,
        characteristics: [{ uuid: characteristicUuid, properties: ['write', 'notify'] }]
      });
      added = p;
    }
    if (!s.cancelled && !p.advertising) {
      s.requested = true;
      observePeer(s);
      await p.advertise({ serviceUUIDs: [serviceUuid], connectable: true });
    }
  } catch (err) { failureMessage = startFailure(err, added !== p); }
  s.opening = false;
  if (session !== s) return;
  if (!s.requested) return finish(s, p.advertising ? alreadyActive : s.cancelled ? 'Start cancelled.' : failureMessage);
  if (s.cancelled) return stopRadio(s);
  if (!p.advertising) return finish(s, failureMessage || 'Advertising was not confirmed. Check beacio before trying again.');
  if (failureMessage) {
    clearPeer(s);
    return show('Still advertising. Tap Stop advertising.');
  }
  s.active = true;
  incoming.textContent = s.earlyWrite ?? '';
  s.earlyWrite = '';
  controls();
  show('Advertising. Check discovery and subscription on the other device.');
};
send.onclick = async () => {
  const s = session;
  if (!s?.active || !s.p.advertising || s.sending) return;
  s.sending = true;
  controls();
  show('Sending…');
  try {
    const result = await s.p.send({ serviceUuid, characteristicUuid, value: new TextEncoder().encode(peer.notificationFromPhoneUtf8) });
    if (session === s && s.active) show(sendStatus(result));
  } catch (err) {
    if (session === s && s.active) show(failure(err ?? {}, 'sending'));
  } finally {
    s.sending = false;
    controls();
  }
};
stop.onclick = () => {
  const s = session;
  if (!s) return;
  s.cancelled = true;
  clearPeer(s);
  controls();
  return stopRadio(s, true);
};`, { peer: chatPeer, unavailable: 'Bluetooth advertising is unavailable here. Simulate a peer to try it.' });
}
