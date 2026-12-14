import { UsageError } from '../../errors.js';
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROFILES, runExample } from '../../tools/example.js';
import { printHelp } from '../help.js';

const metadata = new Set([
  'AGENTS.md', 'CLAUDE.md', 'package.json', 'package-lock.json', 'npm-shrinkwrap.json',
  'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb', 'bun.lock', 'deno.lock',
]);

function projectBlocker(root: string) {
  const entries = readdirSync(root, { withFileTypes: true });
  if (entries.some(file => file.name === 'index.html')) {return 'index.html';}
  return entries.find(file => !file.name.startsWith('.') &&
    !(file.name === 'node_modules' && file.isDirectory()) &&
    !(metadata.has(file.name) || (file.isFile() && /^(?:readme|license)/i.test(file.name))))?.name;
}

export function projectNotice(blocker: string, json: boolean) {
  // Only print an arbitrary local name in the terminal, escaped and bounded.
  const name = blocker === 'index.html' ? blocker : json ? 'another project entry' : JSON.stringify(blocker.slice(0, 100));
  return 'Preserved existing files. Found ' + name + '. Run beacio check here, or start in a separate directory such as ./beacio-app/.';
}

export function createApp(root: string, profile: (typeof PROFILES)[number], dryRun: boolean) {
  const blocker = projectBlocker(root);
  if (blocker) {return { blocker } as const;}
  const { html, preconditions, spec_citations, source_url, peer_test } = runExample({ profile });
  if (!dryRun) {writeFileSync(join(root, 'index.html'), html, { flag: 'wx' });}
  return {
    profile, path: 'index.html', dryRun, created: !dryRun, simulationOnly: profile === 'lock',
    preconditions, spec_citations, source_url, ...(peer_test ? { peer_test } : {}),
  };
}

export function app(args: Array<string>) {
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) {
    printHelp();
    return;
  }
  const dryRun = args.includes('--dry-run');
  const inputs = args.filter(arg => arg !== '--dry-run');
  const profile = PROFILES.find(name => name === (inputs[0] ?? 'custom'));
  if (!profile || inputs.length > 1 || args.length !== inputs.length + Number(dryRun)) {
    throw new UsageError('Choose one example or use beacio app custom to inspect a documented BLE service locally. Run beacio app --help.');
  }
  const result = createApp(process.cwd(), profile, dryRun);
  if (result.blocker !== undefined) {throw new Error(projectNotice(result.blocker, false));}
  if (dryRun) {console.log('Would create index.html · ' + profile); return;}
  const { preconditions, spec_citations } = result;
  console.log('Created index.html · ' + profile + ' · No build or SDK needed.');
  if (profile === 'switchbot-curtain' || profile === 'switchbot-curtain-3') {
    console.log(spec_citations[0]);
    console.log('Try simulator first. Read sample details, enable simulated movement, then set 50% and verify the reported position. Exit simulator before connecting.');
  }
  for (const step of preconditions) {console.log(step);}
  if (profile === 'lock') {
    console.log('Open index.html locally. Test Cancel, then confirm one simulation. This example has no BLE integration to check.');
    return;
  }
  console.log('Run beacio check before testing. Safari setup · https://beacio.com/setup');
}
