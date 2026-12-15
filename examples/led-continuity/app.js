// The page: the lamp, the steps, the banner and the buttons. blink.js does the Bluetooth part.
import {
  connect, connected, leavePage, readLamp, startForegroundBlinking, switchOff,
  canProgram, startBackgroundBlinking, previousProgram, savedProgram, stopBackgroundBlinking,
  StorageUnavailable, UnverifiedConnection,
} from './blink.js?v=2.2.4.1';

const $ = (id) => document.getElementById(id);

let state = 'disconnected'; // disconnected | unsupported | connected | foreground | starting | background | recovered
let led = 'unknown'; // what the LED last reported: on, off or unknown
let leftPage = false; // the page was hidden while it blinked (step 5 is done)
let foreground;
let starting;
let program; // background registration, plus write approval only for the session that started it
let busy = false;
let review = 0;
let unverified = false;
const warning = 'Background connection still unverified. Check this site’s background settings in beacio.';
const missingProgram = 'Program no longer listed. No off command sent. Check background settings in beacio.';

async function connectLed() {
  if (typeof navigator.bluetooth?.requestDevice !== 'function') return render('unsupported');
  led = 'unknown';
  await connect(showValue, onDisconnected); // opens the chooser at once, inside this tap
  render('connected');
  lookForLeftover();
}

// Check on load, on return and when beacio becomes available. A tap supersedes
// a pending check. Stop always starts its own fresh lookup.
async function lookForLeftover(afterStop = '') {
  const check = ++review;
  try {
    const saved = await previousProgram(program, true);
    if (check !== review || saved === null) return;
    if (saved && state === 'foreground') {
      unverified = true;
      $('msg').textContent = warning;
      return;
    }
    if (unverified) $('msg').textContent = afterStop;
    unverified = false;
    if (program && !saved) {
      program = undefined;
      $('fg-input').checked = true;
      render(connected() ? 'connected' : 'disconnected');
      $('msg').textContent = missingProgram;
    } else if (!program && saved) {
      program = saved;
      render('recovered');
    }
    if (saved?.warning) $('msg').textContent = saved.warning;
  } catch (error) {
    if (check !== review) return;
    if (error instanceof StorageUnavailable && !program && !canProgram() && !unverified) return;
    if (error instanceof UnverifiedConnection) unverified = true;
    $('msg').textContent = afterStop ? afterStop + ' ' + warning : error.message;
  }
}

function startBlinking() {
  // A tap supersedes any pending status check. Consult the saved record first
  // so even an immediate Start cannot put a second timer on the lamp.
  let prior;
  try { prior = savedProgram(); }
  catch (error) {
    // Browsers can deny storage while standard foreground Web Bluetooth still works.
    if (!(error instanceof StorageUnavailable) || $('bg-input').checked) throw error;
    if (canProgram()) unverified = true;
  }
  if (prior) {
    program = prior;
    render('recovered');
    lookForLeftover();
    return;
  }
  if ($('bg-input').checked) return startBackground();
  startForeground();
}

function startForeground() {
  foreground = startForegroundBlinking((error) => {
    foreground = undefined;
    if (state !== 'foreground') return;
    render(connected() ? 'connected' : 'disconnected');
    $('msg').textContent = unverified ? error.message + ' ' + warning : error.message;
  });
  leftPage = false;
  render('foreground');
  lookForLeftover();
}

async function startBackground() {
  const controller = new AbortController();
  starting = controller;
  render('starting');
  $('msg').textContent = 'Starting the program. Wait for confirmation before leaving.';
  $('go').disabled = false; // allow Stop even while the companion is replying
  try {
    program = await startBackgroundBlinking(controller.signal);
  } catch (error) {
    render(connected() ? 'connected' : 'disconnected');
    throw error;
  } finally {
    starting = undefined;
    $('go').disabled = true;
  }
  leftPage = false;
  unverified = false;
  render('background');
  if (controller.signal.aborted) return stop();
  if (program.warning) $('msg').textContent = program.warning;
}

async function stop() {
  // A fresh connection, even to the same LED, has no approval to send OFF.
  if (!program && !foreground) return;
  const wasForeground = Boolean(foreground);
  let approved = program ? program.link : foreground;
  foreground = undefined;
  let missing = false;
  if (program) {
    try {
      missing = !await stopBackgroundBlinking(program);
    } catch (error) {
      $('msg').textContent = error.message + ' Retry Stop.';
      return;
    }
    program = undefined;
    unverified = false;
    if (missing) approved = undefined;
  }
  let message = '';
  try {
    if (!await switchOff(approved)) {
      message = missing ? missingProgram : 'Stopped. The LED keeps its last state.';
    }
  } catch (error) {
    message = 'Blinking stopped. Could not switch off the LED. ' + error.message;
  }
  $('fg-input').checked = true; // background mode always needs a deliberate choice
  render(connected() ? 'connected' : 'disconnected');
  $('msg').textContent = message;
  if (wasForeground) {
    const result = message || 'Foreground stopped.';
    if (unverified) $('msg').textContent = result + ' ' + warning;
    lookForLeftover(result);
  }
}

function onDisconnected() {
  // The registration can outlive the page's link. Keep Stop available.
  foreground = undefined;
  if (program) program.link = undefined;
  if (starting) return drawLamp();
  render(program ? state : 'disconnected');
}

// The lamp shows only what the LED itself reported. It is set from the value, never toggled,
// so a notification that arrives twice changes nothing.
function showValue(value) {
  const byte = value.byteLength === 1 ? value.getUint8(0) : undefined;
  if (byte === 1) led = 'on';
  else if (byte === 0) led = 'off';
  else led = 'unknown'; // BE AC, or anything else
  drawLamp();
}

const LAMP = {
  none: { word: 'Not connected', label: 'LED not connected', caption: '' },
  unknown: { word: 'Connected', label: 'LED value unknown', caption: 'waiting for the LED to report on or off' },
  on: { word: 'On', label: 'LED on', caption: 'as reported by the LED' },
  off: { word: 'Off', label: 'LED off', caption: 'as reported by the LED' },
};

function drawLamp() {
  const value = connected() ? led : 'none';
  $('lamp').dataset.led = value;
  $('lamp').setAttribute('aria-label', LAMP[value].label);
  $('word').textContent = LAMP[value].word;
  $('caption').textContent = LAMP[value].caption;
}

// The steps you are on, out of the seven in index.html.
function currentSteps() {
  if (state === 'unsupported') return [1];
  if (state === 'disconnected') return [1, 2];
  if (state === 'connected') return [3, 4];
  if (state === 'starting') return [4];
  if (state === 'recovered') return [7];
  if (leftPage) return [6, 7]; // back on the page, still blinking
  return [5];
}

// Highlight them in the list, and copy them into the card by the lamp.
function drawSteps() {
  const now = currentSteps();
  $('now').replaceChildren();
  for (const step of $('steps').children) {
    const current = now.includes(Number(step.dataset.step));
    step.classList.toggle('now', current);
    if (current) $('now').append(step.cloneNode(true));
  }
}

const BUTTON = {
  disconnected: 'Connect', unsupported: 'Connect', connected: 'Start blinking',
  starting: 'Stop', foreground: 'Stop', background: 'Stop', recovered: 'Stop',
};

function render(next = state) {
  state = next;
  $('app').dataset.state = state; // index.html shows the banner, the card and the setup link from it
  const running = state === 'starting' || state === 'foreground' || state === 'background' || state === 'recovered';
  $('app').toggleAttribute('data-running', running);
  const bg = $('bg-input');
  bg.disabled = !canProgram();
  if (state === 'recovered' || state === 'background') bg.checked = true;
  else if (bg.disabled || state === 'disconnected') $('fg-input').checked = true;
  if (connected() && bg.disabled) $('bg-d').textContent = 'Open this page directly in Safari with beacio to use background programs.';
  else $('bg-d').textContent = 'beacio can keep blinking after you close Safari, until you tap Stop.';
  $('modes').disabled = busy || state !== 'connected';
  $('go').textContent = BUTTON[state];
  $('msg').textContent = unverified ? warning : '';
  drawSteps();
  drawLamp();
}

// One tap, one action. Start allows a pending Stop. Errors show under the main button.
async function run(action) {
  if (busy) return;
  busy = true;
  review++;
  $('go').disabled = true;
  $('stop-leftover').disabled = true;
  $('modes').disabled = true;
  try {
    await action();
  } catch (error) {
    if (error instanceof UnverifiedConnection) unverified = true;
    $('msg').textContent = error.message;
  } finally {
    busy = false;
    $('go').disabled = false;
    $('stop-leftover').disabled = false;
    $('modes').disabled = state !== 'connected';
  }
}

$('go').addEventListener('click', () => {
  if (starting) {
    starting.abort();
    $('go').disabled = true;
    $('msg').textContent = 'Stopping…';
    return;
  }
  if (state === 'disconnected' || state === 'unsupported') run(connectLed);
  else if (state === 'connected') run(startBlinking);
  else run(stop);
});
$('stop-leftover').addEventListener('click', () => run(stop));

// Never stop on hide. On return, show step 6 and read the LED. Avoid overlapping
// a foreground write or drawing the result of a previous connection.
function refresh() {
  if (busy) return;
  render();
  lookForLeftover();
  const link = connected();
  const check = review;
  if (link && state !== 'foreground') {
    readLamp().catch((error) => {
      if (connected() === link && review === check) $('msg').textContent = error.message;
    });
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (state === 'foreground' || state === 'background') leftPage = true;
  } else refresh();
});

render();
lookForLeftover();
window.addEventListener('beacio:extension:ready', refresh);
window.addEventListener('pagehide', () => {
  review++;
  leavePage();
  if (program) {
    program.link = undefined;
    render('recovered');
  }
});
window.addEventListener('pageshow', event => { if (event.persisted) refresh(); });
