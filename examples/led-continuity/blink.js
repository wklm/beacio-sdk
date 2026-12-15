// Your device: put your service, your characteristic and your two commands here.
// A command can be several bytes, for example the encoded command your own SDK sends.
export const SERVICE = '0000fff0-0000-1000-8000-00805f9b34fb';
export const CHARACTERISTIC = '0000fff1-0000-1000-8000-00805f9b34fb'; // the one you write commands to
export const ON = Uint8Array.of(0x01);
export const OFF = Uint8Array.of(0x00);

// The blink: your commands in turn, one every 2 s. Both modes send exactly this.
const COMMANDS = [ON, OFF];
const EVERY_MS = 2000; // beacio's minimum

// A reconnect can return the very same device. Keep listeners, pending operations and
// write approval with this connection only.
let session;
let visit = 0;
export function connected() {
  return session?.device.gatt.connected ? session : undefined;
}

export async function readLamp() {
  const link = connected();
  if (!link || link.pending || link.timer) return;
  const before = link.reports;
  try {
    link.pending = link.characteristic.readValue();
    const value = await link.pending;
    if (connected() === link && link.reports === before) link.show(value);
  } finally {
    link.pending = undefined;
  }
}

// A page restored from the back/forward cache needs a fresh connection and approval.
export function leavePage() {
  visit++;
  const link = session;
  link?.detach();
  link?.device.gatt.disconnect();
}

// Call it straight from the tap: Safari opens the chooser only from a user gesture.
export async function connect(show, onDisconnected) {
  const opened = visit;
  const device = await navigator.bluetooth.requestDevice({ filters: [{ services: [SERVICE] }] });
  if (opened !== visit) throw new Error('Connect again after returning to the page.');
  const link = { device, target: device.id, show, reports: 0, detach };
  session = link;
  function report(event) {
    if (connected() !== link) return;
    link.reports++;
    show(event.target.value);
  }
  function detach() {
    clearInterval(link.timer);
    link.characteristic?.removeEventListener('characteristicvaluechanged', report);
    device.removeEventListener('gattserverdisconnected', detach);
    if (session === link) {
      session = undefined;
      onDisconnected();
    }
  }
  function checkLink() {
    if (connected() !== link) throw new Error('LED disconnected. Connect again.');
  }
  device.addEventListener('gattserverdisconnected', detach);
  try {
    const server = await device.gatt.connect();
    checkLink();
    const service = await server.getPrimaryService(SERVICE);
    checkLink();
    link.characteristic = await service.getCharacteristic(CHARACTERISTIC);
    checkLink();
    link.characteristic.addEventListener('characteristicvaluechanged', report);
    await link.characteristic.startNotifications();
    checkLink();
    if (!link.reports) await readLamp();
    checkLink();
  } catch (error) {
    detach();
    device.gatt.disconnect();
    throw error;
  }
}

// Foreground: the page sends the blink on its own timer.
// Safari slows that timer, then pauses it, while the page is hidden.
export function startForegroundBlinking(onError) {
  const link = connected();
  if (!link) throw new Error('Connect your LED first.');
  let i = 0;
  link.timer = setInterval(async () => {
    if (connected() !== link || !link.timer || link.pending) return;
    try {
      link.pending = link.characteristic.writeValue(COMMANDS[i++ % COMMANDS.length]);
      await link.pending;
    } catch (error) {
      if (connected() === link && link.timer) {
        clearInterval(link.timer);
        link.timer = undefined;
        onError(error);
      }
    } finally {
      link.pending = undefined;
    }
  }, EVERY_MS);
  return link;
}

export async function switchOff(link) {
  if (!link || connected() !== link) return false;
  clearInterval(link.timer);
  link.timer = undefined;
  // Wait even for a failed operation. A late "on" must never land after "off".
  await link.pending?.catch(() => {});
  if (connected() !== link || link.device.id !== link.target) return false;
  await link.characteristic.writeValue(OFF);
  return true;
}

// Background: all pages at this origin share one connection. Use a dedicated origin
// and one tab. The API lists neither the program nor the device, and a replacement
// can reuse the ID. Check the registration again before removing it.
const path = location.pathname.replace(/\/index\.html$/, '/');
const key = 'beacio.led-blink.' + path;
const settings = 'Check this site’s background settings in beacio.';
const changed = 'This page cannot identify the background connection. ' + settings;
const storageError = 'Cannot save or check this program on this device. ' + settings;

function background() {
  if (window.top !== window || !window.isSecureContext) return;
  return window.beacioIOS?.backgroundSync ?? navigator.bluetooth?.backgroundSync;
}

function hasId(item) {
  return typeof item?.id === 'string' && item.id.length > 0;
}

export function canProgram() {
  const sync = background();
  const link = connected();
  return typeof sync?.getRegistrations === 'function' && typeof sync.requestBackgroundConnection === 'function' &&
    hasId(link?.device) && hasId(link?.characteristic);
}

function valid(record) {
  return record?.purpose === 'led-blink' &&
    typeof record.target === 'string' && record.target.length > 0 &&
    hasId(record) &&
    Number.isSafeInteger(record.createdAt) && record.createdAt > 0;
}

export class UnverifiedConnection extends Error {}
export class StorageUnavailable extends UnverifiedConnection {}

function saved() {
  let raw;
  try { raw = localStorage.getItem(key); }
  catch { throw new StorageUnavailable(storageError); }
  if (raw === null) return null;
  let record;
  try { record = JSON.parse(raw); }
  catch { throw new UnverifiedConnection(changed); }
  if (!valid(record)) throw new UnverifiedConnection(changed);
  return record;
}

function same(a, b) {
  return a === b || (a && b && a.id === b.id && a.target === b.target && a.createdAt === b.createdAt);
}

function matches(item, record) {
  return valid(record) && item.type === 'connection' && item.id === record.id &&
    item.createdAt === record.createdAt && item.rule === undefined;
}

class ListingFailure extends Error {}

function dormant(error) {
  return error?.name === 'NotFoundError' && error.message === 'User has not enabled Web Bluetooth for this origin.';
}

const enable = 'In Safari, choose Page Menu → beacio → Enable Web Bluetooth.';

// beacio refuses a background request with a NotSupportedError and its guidance to open beacio and
// return within 10 minutes: after its sentence that the app is not running, or alone below iOS 26.
// The page shows it as it is. The docs name the error only; the sentence is beacio's own. The same
// guidance under another name (a relayed request whose reply timed out, which may have stored the
// registration) keeps the hint and stays uncertain. The page takes beacio's refusal as a refusal:
// its next listing, on return and before Start, still finds a connection it cannot identify.
function needsTheApp(error) {
  return error?.name === 'NotSupportedError' && typeof error.message === 'string' &&
    error.message.includes('Background sync activation required.');
}

async function list(sync) {
  try { return await sync.getRegistrations(); }
  catch (error) {
    throw new ListingFailure(dormant(error) ? enable : 'Could not check the background program. ' + settings, { cause: error });
  }
}

// Re-read local storage after the asynchronous listing, including when another tab
// could have started a program during this check.
async function lookup(sync, record, persisted = true) {
  const items = await list(sync);
  const local = saved();
  const found = items.filter(item => item.type === 'connection' || item.id === record?.id);
  if (!local && !found.length) return; // another tab may already have stopped it
  if (!same(local, record) && (persisted || local)) throw new UnverifiedConnection(changed);
  if (!found.length) return;
  if (found.length !== 1 || !matches(found[0], record)) throw new UnverifiedConnection(changed);
  return found[0];
}

// Check synchronously on Start, even before the extension is ready. A saved program
// needs its own Stop. Looking it up grants no approval for a foreground write.
export function savedProgram() {
  const record = saved();
  if (!record) return;
  if (connected() && connected().device.id !== record.target) {
    throw new UnverifiedConnection('This page saved a program for another LED. Reload before connecting to stop it. ' + settings);
  }
  return { record, persisted: true };
}

// Passive reviews never delete records. An earlier, delayed empty listing can arrive
// after a later review has already confirmed a running program.
export async function previousProgram(active, passive = false) {
  const known = active || savedProgram();
  const sync = background();
  if (!known && !sync?.getRegistrations) return null; // no status available
  try {
    const match = await lookup(sync, known?.record ?? null, known?.persisted);
    if (!match) {
      if (!known || (known.persisted && !saved())) return;
      return { ...known, warning: 'Program no longer listed. Tap Stop to check again. ' + settings };
    }
    return known.persisted ? { ...known, warning: undefined } : known;
  } catch (error) {
    if (passive && error instanceof ListingFailure) {
      if (!known && dormant(error.cause)) return null;
      if (known && sync?.getRegistrations) return { ...known, warning: error.message + ' Retry Stop.' };
    }
    throw error;
  }
}

// Serialize starts and stops from copies of this demo where Web Locks are available.
// Other apps can still change a registration between the check and removal by ID.
function exclusive(action) {
  if (!navigator.locks) return action();
  return navigator.locks.request('beacio.led-blink', { ifAvailable: true }, lock => {
    if (!lock) throw new Error('Another tab is changing this site’s connection. ' + settings);
    return action();
  });
}

async function remove(sync, program) {
  const { record, persisted } = program;
  const found = await lookup(sync, record, persisted);
  if (connected() && connected().device.id !== record.target) throw new UnverifiedConnection(changed);
  if (found) {
    try { await found.unregister(); }
    catch (error) { throw new Error(dormant(error) ? enable : 'Removal failed. ' + settings); }
    if (await lookup(sync, record, persisted)) throw new Error('Removal unconfirmed. ' + settings);
  }
  if (!same(saved(), record)) return false;
  localStorage.removeItem(key);
  return Boolean(found);
}

export function stopBackgroundBlinking(program) {
  return exclusive(() => remove(background(), program));
}

export function startBackgroundBlinking(signal) {
  const link = connected();
  return exclusive(async () => {
    const sync = background();
    if (!link || !canProgram()) throw new Error('Background blinking unavailable. Try Foreground only.');
    if (await previousProgram()) throw new Error('Stop the saved program first. ' + settings);
    if (signal.aborted) throw new Error('Cancelled. No program requested.');
    if (connected() !== link || link.device.id !== link.target || !canProgram() || background() !== sync) {
      throw new Error('LED connection changed. Connect again.');
    }
    const deviceId = link.target;
    const registration = await sync.requestBackgroundConnection({
      deviceId,
      program: {
        deviceId,
        characteristicId: link.characteristic.id,
        activeWhen: 'always',
        cycle: {
          frames: COMMANDS.map((command) => Array.from(command)),
          timer: { cadence: 'uniform', everyMs: EVERY_MS },
        },
      },
    }).catch(error => {
      if (dormant(error)) throw new Error(enable);
      if (needsTheApp(error)) throw new Error(error.message);
      throw new UnverifiedConnection(error.message + ' ' + settings);
    });
    const record = { purpose: 'led-blink', id: registration.id, target: deviceId, createdAt: registration.createdAt };
    if (!matches(registration, record)) throw new UnverifiedConnection(changed);
    const program = { record, persisted: false };
    try {
      if (saved()) throw new UnverifiedConnection(changed);
      localStorage.setItem(key, JSON.stringify(record));
      if (!same(saved(), record)) throw new Error(storageError);
      program.persisted = true;
    } catch {
      // If storage filled up, undo only this registration after a fresh check.
      try { await remove(sync, program); }
      catch { return { ...program, warning: storageError + ' Retry Stop before leaving.' }; }
      throw new Error('Could not save this program. Registration removed. Try Foreground only.');
    }
    return { ...program, link };
  });
}
