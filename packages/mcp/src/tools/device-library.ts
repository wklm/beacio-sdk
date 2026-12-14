import { createRequire } from 'node:module';
import type { deviceProfiles, SWITCHBOT_GATT } from '@beacio/core/devices';
import { UsageError } from '../errors.js';
import policy from '../data/agent-guidance.json' with { type: 'json' };
import excluded from '../data/excluded-services.json' with { type: 'json' };

// The tool registry also loads in a source checkout before the SDK is built.
const require = createRequire(import.meta.url);
function devices() {
  return require('@beacio/core/devices') as { deviceProfiles: typeof deviceProfiles; SWITCHBOT_GATT: typeof SWITCHBOT_GATT };
}

/** Only public profile IDs enter the agent path. Match individual observations on the phone. */
export function deviceIndex() {
  const links = devices().deviceProfiles.map(({ id, name, service }) => `- ${name} · ${id} · ${service}`);
  return [
    'These are documented interfaces. No physical model or firmware is guaranteed. Several models use the same service.',
    'Use beacio devices <id> for sample packets, limits and sources. Keep identifiers and packet data on the phone.',
    ...links,
  ].join('\n');
}

export function deviceRecord(id: string) {
  const profile = devices().deviceProfiles.find(record => record.id === id);
  if (!profile) {throw new UsageError('No matching profile. Use beacio devices for public IDs, or beacio app custom for other protocols.');}
  return {
    notice: 'CLI and MCP only generate code and advice. Check the actual model, firmware, authorization and characteristic properties. ' + policy.consent,
    write_session: 'When supported by @beacio/core/devices, createWriteSession({ device, profile: profile.id }) can enforce grants. Only call grant after a user action. A per-write grant covers one attempt. Revoke on Stop. Verify actual device state separately.',
    profile,
  };
}

function safeLabel(name: string) {
  return name.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

// A single known service is a hint, never permission to apply its commands. The
// standalone finder needs only display labels, no packet data or cloud lookup.
export function finderControls() {
  const catalog = devices();
  const services = new Map<string, string>();
  for (const { service, name } of catalog.deviceProfiles) {
    if (excluded.includes(service)) {continue;}
    services.set(service, service === catalog.SWITCHBOT_GATT.service ? 'SwitchBot (shared service)' : name);
  }

  const fields = `<p>Inspect a service on this device. This page keeps the results here. Choose a service or enter its UUID. With neither, you can only select a device.</p>
<label>Look for
<select id="known">
<option value="">Custom service or chooser only</option>
${Array.from(services, ([id, name]) => `<option value="${id}">${safeLabel(name)}</option>`).join('\n')}
<option value="listed">Check all ${services.size} services listed above</option>
</select></label>
<label>Service UUID (optional) <input id="service" autocapitalize="off" autocomplete="off"></label>`;

  const setup = `const services = new Map(${JSON.stringify([...services]).replaceAll('<', String.raw`\u003c`)});
const known = byId('known');
const field = byId('service');
known.onchange = () => { if (known.value) field.value = ''; };
field.oninput = () => { if (field.value) known.value = ''; };
function emptyIfMissing(error) {
  if (error.name === 'NotFoundError' && error.message !== 'User has not enabled Web Bluetooth for this origin.') return [];
  throw error;
}
function lockChoice(locked) {
  field.disabled = locked;
  known.disabled = locked;
}`;
  return { fields, setup };
}

// In multi-service mode a prior grant must never expand the requested list.
// Only list metadata, even if a characteristic advertises write support.
export const finderRead = `const found = listed ? await server.getPrimaryServices().catch(emptyIfMissing) : [await server.getPrimaryService(wanted)];
    if (run !== session) return;
    const lines = [];
    for (const service of found) {
      if (listed && !services.has(service.uuid)) continue;
      const chars = await service.getCharacteristics().catch(emptyIfMissing);
      if (run !== session) return;
      const label = services.get(service.uuid) || 'Custom service';
      const properties = chars.map(c => {
        const flags = ['read','notify','indicate','write','writeWithoutResponse'].filter(k => c.properties?.[k]);
        return c.uuid + (flags.length ? ' (' + flags.join(', ') + ')' : '');
      });
      lines.push(label + ' · ' + (properties.join(', ') || 'No characteristics found'));
    }
    if (!lines.length) stop.onclick();
    show(lines.length ? 'Granted characteristics · ' + lines.join(' · ') + '. Verify the model and protocol before any action.'
      : 'None of these services found. Check the exact model and try a documented service UUID. Broadcast-only devices may need an advertisement scan.');`;
