import { z } from 'zod';
import examplesData from '../data/examples.json' with { type: 'json' };
import { docsUrl, ToolInputError } from './_common.js';
import { page } from './app-page.js';
import { centralPage } from './central-page.js';
import { curtainModels, curtainPage } from './curtain-page.js';
import { peerDetails, peerSchema, peerSteps } from './demo-peer.js';
import { peripheralPage, registrationPage } from './extra-pages.js';
import { guideUrl, SITE_PASS } from './ios-extras-guide.js';

export const PROFILES = ['heart-rate', 'battery', 'cgm', 'lock', 'beacon', 'peripheral-chat', 'custom', ...curtainModels] as const;
type Profile = (typeof PROFILES)[number];

export const exampleOutput = z.object({
  code: z.string(),
  html: z.string(),
  peer_test: peerSchema.optional(),
  preconditions: z.array(z.string()),
  spec_citations: z.array(z.string()),
  source_url: z.url(),
});

function forProfile(profile: Profile) {
  switch (profile) {
    case 'switchbot-curtain':
    case 'switchbot-curtain-3': return curtainPage(profile);
    case 'lock':
      return page('Lock simulation', '<button id="start">Simulate unlocking</button>', `function supported() { return true; }
start.onclick = () => {
  if (confirm('Simulate one unlock?')) show('Simulated · Unlocked. No command was sent.');
  else show('Cancelled');
};`);
    case 'beacon': return registrationPage('beacons');
    case 'peripheral-chat': return peripheralPage();
    default: return centralPage(profile);
  }
}

function source(profile: Profile) {
  switch (profile) {
    case 'switchbot-curtain':
    case 'switchbot-curtain-3': return 'https://github.com/wklm/beacio-sdk/tree/main/examples/curtain';
    case 'custom': return docsUrl('/quickstart.md');
    case 'battery': return docsUrl('/recipes.md', 'battery-level');
    case 'beacon': return guideUrl('beacons');
    case 'peripheral-chat': return guideUrl('peripheral');
    case 'cgm': return docsUrl('/recipes.md', 'cgm-continuous-glucose-monitor');
    default: return docsUrl('/recipes.md', profile);
  }
}

export function runExample({ profile }: { profile: Profile }): z.infer<typeof exampleOutput> {
  if (!PROFILES.includes(profile)) {throw new ToolInputError('invalid_arguments', `profile must be one of ${PROFILES.join(', ')}`);}
  const entry = examplesData[profile];
  const extra = profile === 'beacon' || profile === 'peripheral-chat';
  const sample = forProfile(profile);
  const { peer_test } = peerDetails(sample);
  const preconditions = [
    ...(extra ? [SITE_PASS, 'Run the beacio companion app and check the requested method.'] : []),
    ...(profile === 'lock' ? [] : ['Use HTTPS. On iPhone or iPad open in Safari and allow beacio on the site.']),
    ...entry.preconditions,
    ...(peer_test ? [peerSteps(peer_test)] : []),
  ];
  return { ...entry, ...sample, preconditions, source_url: source(profile) };
}

export const exampleTool = {
  name: 'beacio_example',
  title: 'Build a BLE page for any service',
  description: 'Get standalone HTML, or use beacio app <profile> in an empty folder to skip copying a long response. Use custom for any BLE service. Simulate a known SwitchBot Curtain or Curtain 3 before movement. Also covers heart rate, battery, CGM packet size, a simulated lock, beacon alerts and a GATT peripheral peer.',
  run: runExample,
};
