import policy from '../data/agent-guidance.json' with { type: 'json' };
import { z } from 'zod';
import { PREVIEW_RELEASE } from '../preview/release.js';
import frameworkNotes from '../data/install-plan.json' with { type: 'json' };
import { docsUrl, ToolInputError } from './_common.js';
import { PEER_HINT, peerDetails, peerSchema } from './demo-peer.js';
import { runExample } from './example.js';
import { scanPage } from './scan-page.js';
import { registrationPage } from './extra-pages.js';
import { CAPABILITY, guideUrl, IOS_EXTRAS_APIS, runIOSExtrasGuide, SITE_PASS } from './ios-extras-guide.js';

export const FRAMEWORKS = ['html', 'react', 'vue', 'svelte', 'angular', 'next'] as const;
type Framework = (typeof FRAMEWORKS)[number];
export const PACKAGE_MANAGERS = ['npm', 'pnpm', 'yarn', 'bun', 'cdn'] as const;
type PackageManager = (typeof PACKAGE_MANAGERS)[number];
export const INTENTS = ['connect', 'background', 'alerts', 'nearby', 'beacons', 'peripheral', 'programs', 'lock-screen'] as const;
export type Intent = (typeof INTENTS)[number];

interface InstallPlanInput {
  framework?: Framework;
  package_manager?: PackageManager;
  include_ios_extras?: boolean;
  intent?: Intent;
}

export function validateStack({ framework, package_manager }: InstallPlanInput) {
  if (framework !== undefined && !FRAMEWORKS.includes(framework)) {
    throw new ToolInputError('invalid_arguments', `framework must be one of ${FRAMEWORKS.join(', ')}`);
  }
  if (package_manager !== undefined && !PACKAGE_MANAGERS.includes(package_manager)) {
    throw new ToolInputError('invalid_arguments', `package_manager must be one of ${PACKAGE_MANAGERS.join(', ')}`);
  }
}

export const safariCapabilities = [
  ['background', 'Keep a connection while hidden or offer a rule that responds to a GATT notification', 'backgroundSync', 'requestBackgroundConnection'],
  ['peripheral', 'Let a peer connect to the phone', 'peripheral', 'addService + advertise'],
  ['alerts', 'Alert on a changing value', 'notifications', 'registerCharacteristicNotifications'],
  ['nearby', 'See BLE advertisements while the page is visible', 'scan', 'navigator.bluetooth.requestLEScan'],
  ['beacons', 'Alert on nearby advertisements in the background', 'beacons', 'registerBeaconScanning'],
  ['programs', 'Run bounded writes while hidden', 'programs', 'declareProgram'],
  ['lock-screen', 'Show a reading on the Lock Screen', 'liveActivity', 'Automatic hold, no JS API'],
] as const;

export const scanDetails = {
  source_url: docsUrl('/api-reference.md', 'scanning-advertisements'),
  fallback: 'Check requestLEScan itself. watchAdvertisements requires a previously granted device.',
  teardown: 'Stop the returned scan and remove the advertisementreceived listener when hidden or on Stop.',
};

export const installOutput = z.object({
  delivery: z.object({
    discover: z.array(z.string()), check: z.array(z.string()), review: z.array(z.string()),
    shareReview: z.array(z.string()),
    hostingEnabled: z.boolean(), publishRequiresApproval: z.literal(true), handoff: z.string(),
  }),
  intent: z.enum(INTENTS),
  steps: z.array(z.string()),
  capabilities: z.array(z.object({
    intent: z.enum(INTENTS), goal: z.string(), api: z.enum([...IOS_EXTRAS_APIS, 'scan']), method: z.string(),
    source_url: z.url(), fallback: z.string().optional(), teardown: z.string().optional(),
  })),
  code_snippet: z.string(),
  peer_test: peerSchema.optional(),
  actions: z.object({
    commands: z.array(z.string()),
    files_to_edit: z.array(z.object({ op: z.literal('create'), path: z.string(), insert: z.string(), note: z.string() })),
  }),
  source_url: z.url(),
});

function starter(intent: Intent) {
  switch (intent) {
    case 'peripheral': return runExample({ profile: 'peripheral-chat' });
    case 'nearby': return scanPage();
    case 'beacons': return registrationPage('beacons');
    case 'background': return registrationPage('backgroundSync');
    case 'alerts': return registrationPage('notifications');
    case 'lock-screen': return runExample({ profile: 'heart-rate' });
    case 'programs': return { code: runIOSExtrasGuide({ api: 'programs' }).example, html: null };
    default: return runExample({ profile: 'custom' });
  }
}

const intentNotes: Record<Intent, string> = {
  connect: 'Start read-only. Use an existing protocol or a documented service UUID. Name and manufacturer filters grant no services. Open the chooser directly from a tap. For a known model use beacio_example, including switchbot-curtain and switchbot-curtain-3. Ask for the model before choosing a curtain protocol. To avoid copying long HTML use beacio app <profile> in an empty folder. See beacio://profiles or run beacio devices for protocol evidence. Use the local finder with a service name or UUID when the protocol is unknown.',
  peripheral: 'The phone advertises a custom service without a chooser. Test only the requested operations. Match the expected bytes on the phone for writes and on a second central for reads, notifications or indications. Verify Stop on both devices.',
  nearby: 'For foreground broadcasts, call requestLEScan from a tap. It needs no device chooser or website pass. Stop when hidden. watchAdvertisements is a separate method on an already granted BluetoothDevice.',
  beacons: 'For background alerts use registerBeaconScanning with a documented advertised service UUID. Test delivery and provide Stop. For foreground-only broadcasts use the nearby intent.',
  background: 'This example uses live Heart Rate notifications. Adapt to the requested service. Expect gaps. Buffering is limited to one hour and 16 MB per site. Verify band history for overnight coverage. For an automatic noncritical response to a GATT notification, read the optional rule in the backgroundSync guide before offering it.',
  alerts: 'The example uses a notifying, one-byte Battery Level. Adapt the decoder to the actual payload. Heart Rate Measurement starts with flags.',
  programs: 'Adapt this function to the granted characteristic and a documented, noncritical frame. Require separate consent. The extension runs for up to five minutes, often less. Keep manual controls.',
  'lock-screen': 'The automatic hold needs the companion and enabled Live Activities. No JS call or website pass. The latest value cannot replace a history.',
};

export function runInstallPlan(input: InstallPlanInput = {}): z.infer<typeof installOutput> {
  validateStack(input);
  const { framework = 'html', intent = 'connect' } = input;
  if (!INTENTS.includes(intent)) {throw new ToolInputError('invalid_arguments', `intent must be one of ${INTENTS.join(', ')}`);}
  const app = starter(intent);
  const peer = peerDetails(app);
  const steps = [
    'Safari has no native Web Bluetooth. beacio enables navigator.bluetooth for BLE on iPhone and iPad without an SDK. Keep native browser support elsewhere. Preserve a working app.',
    intentNotes[intent],
    ...(intent === 'connect' ? [policy.protocol] : []),
    ...(peer.peer_test ? [PEER_HINT] : []),
    ...(app.html ? [frameworkNotes[framework]] : []),
    'For background work or peripheral mode, use beacio_ios_extras_guide with the matching api below. The companion app supports background connections, alerts, beacons and peripheral mode. declareProgram runs in the extension.',
    SITE_PASS,
    CAPABILITY,
    'Test locally. Use an authorized HTTPS preview in Safari and show https://beacio.com/setup if needed. Open Settings → Apps → Safari → Extensions → beacio. Turn on Allow Extension, then under Permissions choose Other Websites → Allow.',
    policy.phone,
    policy.consent,
    'Keep data local. CLI and MCP generate code. Your page obtains consent and runs the commands.',
  ];
  if (input.package_manager === 'cdn') {
    const assetHost = 'cdn.beacio.com';
    steps.push(`A plain HTTPS page works without a loader. For an optional script on a public, shareable page, check the exact release and artifact first. The ${assetHost} service requires a full semantic version. Keep one loader and test before using it.`);
  }
  if (input.include_ios_extras) {steps.push('Check window.beacioIOS.backgroundSync.getRegistrations() before registering, on return and before Stop. A prior connection program can persist. Verify connection ownership by more than id. Compare createdAt and check for a rule. If uncertain, review background settings in beacio. Use unregister() only on a matching handle and verify removal.');}
  const files = framework === 'html' && app.html ? [{
    op: 'create' as const, path: 'index.html', insert: app.html, note: 'New apps only. Never overwrite an existing page.',
  }] : [];
  return {
    intent, steps, ...peer,
    delivery: {
      discover: ['beacio', '--json'],
      check: ['beacio', 'check', '--intent', intent, '--json'],
      review: ['beacio', 'preview', '<directory>', '--json'],
      shareReview: ['beacio', 'share', '<directory>', '--json'],
      hostingEnabled: PREVIEW_RELEASE.enabled,
      publishRequiresApproval: true,
      handoff: 'Use the matching local CLI if available. Review only finished static files. Confirm the site and exact build before making it public. Use an authorized HTTPS link in a regular Safari tab or return the files. Keep the same origin. On a temporary site require independent Stop for persistent work.',
    },
    capabilities: safariCapabilities.map(([key, goal, api, method]) => {
      if (api === 'scan') {
        return { intent: key, goal, api, method, ...scanDetails };
      }
      const details = key === intent || input.include_ios_extras ? runIOSExtrasGuide({ api }) : undefined;
      return {
        intent: key, goal, api, method, source_url: guideUrl(api),
        ...(details ? { fallback: details.fallback, teardown: details.teardown } : {}),
      };
    }).sort((a, b) => Number(b.intent === intent) - Number(a.intent === intent)),
    code_snippet: files.length ? app.code : app.html ?? app.code,
    actions: { commands: [], files_to_edit: files },
    source_url: docsUrl('/quickstart.md'),
  };
}

export const installPlanTool = {
  name: 'beacio_install_plan',
  title: 'Start a Bluetooth web app for Safari',
  description: 'Start here for iPhone or iPad BLE. With no arguments get a custom-service page and goal-to-feature guide. Choose an intent for locked-screen connections, foreground broadcasts, background alerts, bounded programs or advertising a GATT service from the phone. No SDK required.',
  run: runInstallPlan,
};
