import { z } from 'zod';
import iosExtrasData from '../data/ios-extras.json' with { type: 'json' };
import { docsUrl, ToolInputError } from './_common.js';
import { SITE_ACTIVATION } from './app-page.js';
import { PEER_HINT, peerDetails, peerSchema } from './demo-peer.js';
import { registrationPage, peripheralPage } from './extra-pages.js';

export const IOS_EXTRAS_APIS = [
  'backgroundSync', 'notifications', 'liveActivity', 'beacons', 'peripheral', 'programs', 'whiteLabel',
] as const;
export type IOSExtrasApi = (typeof IOS_EXTRAS_APIS)[number];

export const IOS_EXTRAS_DOC_PATH = '/premium.md';

const HASHES: Record<IOSExtrasApi, string> = {
  backgroundSync: 'keep-a-session-active',
  notifications: 'characteristic-alerts',
  liveActivity: 'live-activities',
  beacons: 'nearby-beacons',
  peripheral: 'make-the-phone-a-ble-peripheral',
  programs: 'timed-writes',
  whiteLabel: 'white-label--your-brand-in-the-app-store',
};

export function guideUrl(api: IOSExtrasApi): string {
  return docsUrl(IOS_EXTRAS_DOC_PATH, HASHES[api]);
}

export const SITE_PASS = 'Background sync, background beacon scans, background write programs and peripheral mode need a website pass on a top-level HTTPS DNS hostname. For these extras avoid embedded previews, IP addresses and localhost. Foreground scans need no website pass. An unregistered website can try them for 30 days from the first request for its pass. No email or form is needed. Offer operator registration only for the stable production origin. A preview has its own pass.';
export const CAPABILITY = 'Check the specific window.beacioIOS method. NotSupportedError can mean platform, pass or companion availability. InvalidStateError can mean the check is pending. For “User has not enabled Web Bluetooth for this origin.” activate the site in Safari. ' + SITE_ACTIVATION;
const REGISTRATIONS = 'Check getRegistrations() before registration, on return and before Stop. A registration can outlive the page. It ends 30 days after creation, separately from the website pass. A new connection registration without a program can retain an earlier program. Never reuse an unknown registration.';

const program = `// Bind to a separate, explicit action on a connected, granted, noncritical target.
// Pass a verified operation record, a documented frame and a clear target description.
// Require effect: 'actuate' and confirmation: 'connection-session'. Never infer either from a writable flag.
async function arm(device, characteristic, frame, effect, stop, operation) {
  const sync = window.beacioIOS?.backgroundSync;
  if (typeof sync?.declareProgram !== 'function') return 'Keep manual controls';
  if (!device.gatt?.connected || !characteristic.id || characteristic.service.device !== device) {
    return 'Rediscover the granted characteristic';
  }
  if ((!Array.isArray(frame) && !(frame instanceof Uint8Array)) || !frame.length ||
      !Array.from(frame).every(n => Number.isInteger(n) && n >= 0 && n <= 255) ||
      typeof effect !== 'string' || !effect.trim()) {
    return 'Supply documented bytes and describe the target and effect';
  }
  if (operation?.effect !== 'actuate' || operation.confirmation !== 'connection-session') {
    return 'Keep manual controls for unknown or per-write actions';
  }
  const bytes = Array.from(frame);
  if (!confirm(effect + ' · Replace any existing declaration? Up to 3 writes in 10 seconds while hidden.')) {
    return 'Cancelled';
  }
  stop.onclick = () => device.gatt.disconnect();
  try {
    const reply = await sync.declareProgram({
      deviceId: device.id,
      characteristicId: characteristic.id,
      activeWhen: 'pageHidden',
      cycle: { frames: [bytes], timer: { cadence: 'windowOnly', windowMs: 2000 } },
      stop: { afterWrites: 3, afterDurationMs: 10000, onReturn: 'end' }
    });
    return reply.window === 'armed' ? 'Armed for next hide' : 'Check program state';
  } catch (err) {
    if (err.name === 'InvalidStateError') return 'Check readiness before trying again';
    if (err.name !== 'NotSupportedError') throw err;
    return 'Check website pass and platform support';
  }
}`;

function example(api: IOSExtrasApi) {
  switch (api) {
    case 'programs': return { example: program };
    case 'whiteLabel': return { example: '// Custom branding is arranged separately. No JavaScript API.' };
    case 'liveActivity': return { example: '// Open a normal BLE connection. The person controls Live Activities in the companion app.' };
    default: {
      const sample = api === 'peripheral' ? peripheralPage() : registrationPage(api);
      return { example: sample.html, ...peerDetails(sample) };
    }
  }
}

const rule = Object.freeze({
  option_type: 'BackgroundRuleInit',
  requires_gesture: true,
  requires_separate_consent: true,
  automatic_retry: false,
  consent: 'Review existing work in beacio first. Confirm the device, trigger, persistent effect, limits and independent Stop. Keep critical writes manual with confirmation every time.',
  setup: 'From a Connect tap, call requestDevice with all required service grants, connect and await startNotifications() on the trigger. For optional rule.setup, check release support. With permission, send and verify the setup writes from the page first. Offer those same writes. Adding or changing setup needs fresh approval. With consent, use a fresh Offer tap for requestBackgroundConnection({ deviceId, rule }) without program.',
  recovery: 'The Connect gesture can expire. Never retry the offer automatically. On SecurityError wait for a fresh Offer tap. Recheck the device, connection and all live characteristics. After a disconnect, rediscover and resubscribe before enabling Offer. Every setup write must be safe to repeat, such as enabling reports. The companion replays the list in order each time it starts listening, including on reconnect, service changes and app restart. After a device error it can retry from the first write even on the same connection.',
  buffers: 'Use a 1–32 byte BufferSource for when.dataPrefix. Use 1–8 distinct BufferSource values for send.values. Optional rule.setup takes 1–8 writes of { characteristic, value, response? }. Use 1–512 bytes per value within the write limit. Use Uint8Array for each buffer. Use response "required" for a write with response, "never" for one without, or omit it to use the characteristic properties.',
  trigger: 'Match rule.when.dataPrefix on rule.when.characteristic. For an eligible match the companion writes the next documented value from rule.send.values to rule.send.characteristic. It can skip matches during another write or within rule.minimumInterval.',
  limits: 'Set rule.stop.afterWrites and rule.stop.afterDuration (ms) per run. A later match can start another run under the same approval.',
  status: 'The person approves in beacio. Read registration.rule.state (prompt, granted or denied) and .active separately, then listen for change. An approved rule can be inactive. A denied replacement can leave an older rule active. Verify the effect on the device.',
  teardown: 'A rule can survive page closure and unregister(). Use Stop in beacio to pause the rule. Removing the site in beacio revokes its approval and removes its other registrations too. Confirm the scope and verify the result.',
  fallback: 'Platform support for background rules starts with iOS 26 and iPadOS 26. Check that the installed beacio release supports rules. If unavailable or registration.rule is missing, review the connection and any previous rule in beacio before using manual controls.',
});

export const guideSchema = z.object({
  description: z.string(),
  requires_app_store: z.boolean(),
  requires_companion: z.boolean(),
  prerequisites: z.array(z.string()),
  fallback: z.string(),
  teardown: z.string(),
  rule: z.object({
    option_type: z.literal('BackgroundRuleInit'),
    requires_gesture: z.literal(true),
    requires_separate_consent: z.literal(true),
    automatic_retry: z.literal(false),
    recovery: z.string(), buffers: z.string(),
    consent: z.string(), setup: z.string(), trigger: z.string(), limits: z.string(),
    status: z.string(), teardown: z.string(), fallback: z.string(),
  }).optional(),
  example: z.string(),
  peer_test: peerSchema.optional(),
  source_url: z.url(),
});

export function runIOSExtrasGuide({ api }: { api: IOSExtrasApi }): z.infer<typeof guideSchema> {
  if (!IOS_EXTRAS_APIS.includes(api)) {
    throw new ToolInputError('invalid_arguments', `api must be one of ${IOS_EXTRAS_APIS.join(', ')}`);
  }
  const entry = iosExtrasData[api];
  const sample = example(api);
  const prerequisites = api === 'liveActivity' || api === 'whiteLabel' ? [] : [SITE_PASS, CAPABILITY];
  if (entry.requires_companion) {prerequisites.push('Run the beacio companion app.');}
  if (sample.peer_test) {prerequisites.push(PEER_HINT);}
  if (['backgroundSync', 'notifications', 'beacons'].includes(api)) {prerequisites.push(REGISTRATIONS);}
  return {
    ...entry, prerequisites, ...sample, source_url: guideUrl(api),
    ...(api === 'backgroundSync' ? { rule } : {}),
  };
}

export const iosExtrasGuideTool = {
  name: 'beacio_ios_extras_guide',
  title: 'Add background or peripheral features in Safari',
  description: 'Get an example, prerequisites, fallback and stop instructions for a connection while hidden, alerts, nearby beacons, bounded write programs, or making the phone a peripheral. Also covers the automatic Lock Screen hold and white-label service.',
  run: runIOSExtrasGuide,
};
