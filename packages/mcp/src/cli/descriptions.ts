import { deviceProfiles } from '@beacio/core/devices';
import { PROFILES } from '../tools/example.js';
import { INTENTS } from '../tools/install-plan.js';
import { FRAMEWORKS } from './utils/framework-detect.js';

export type CliCommand = 'app' | 'devices' | 'init' | 'check' | 'migrate';

export function action(effect: 'read' | 'create' | 'change', command: CliCommand | 'guide' | 'preview', ...args: Array<string>) {
  return { argv: ['beacio', command, ...args, '--json'], effect, requiresApproval: effect === 'change' };
}

const dry = { type: 'flag', description: 'Report the proposed local changes without writing files.' };

export const cliDescriptions = {
  app: {
    description: 'Create a standalone page in an empty directory or one containing only project metadata. Use custom for any documented BLE service.',
    actions: {
      review: action('read', 'app', '<profile>', '--dry-run'),
      create: action('create', 'app', '<profile>'),
    },
    arguments: {
      profile: { type: 'string', enum: PROFILES, default: 'custom' },
      '--dry-run': dry,
    },
  },
  devices: {
    description: 'List optional protocol facts or look up a public profile. Keep device identifiers and packets on the phone.',
    actions: {
      list: action('read', 'devices'),
      lookup: action('read', 'devices', '<id>'),
    },
    arguments: { id: { type: 'string', enum: deviceProfiles.map(record => record.id) } },
  },
  init: {
    description: 'Preserve existing code or start a read-only page alongside project metadata. Review optional project guidance separately.',
    actions: {
      review: action('read', 'init', '--dry-run'),
      start: action('create', 'init'),
      framework: action('create', 'init', '--framework', '<name>'),
      guidance: action('read', 'init', '--agents'),
      append: action('change', 'init', '--agents', '--apply', '--review', '<sha256>'),
      reviewRemoval: action('read', 'init', '--agents', '--remove'),
      remove: action('change', 'init', '--agents', '--remove', '--apply', '--review', '<sha256>'),
    },
    arguments: {
      '--framework': { type: 'string', enum: FRAMEWORKS, description: 'Override framework detection. May be combined with --dry-run.' },
      '--agents': { type: 'flag', description: 'Preview versioned guidance in AGENTS.md and CLAUDE.md up to the Git root. Stale blocks return stale_guidance with a replacement preview.' },
      '--apply': { type: 'flag', description: 'With approval, apply the guidance changes. Use the reviewed next.argv. Requires --agents and --review.' },
      '--review': { type: 'string', pattern: '^[0-9a-f]{64}$', from: 'review.sha256', description: 'Bind --apply to the exact guidance preview.' },
      '--remove': { type: 'flag', description: 'With --agents, preview removal of managed blocks. Apply the exact reviewed digest only after approval.' },
      '--force': { type: 'flag', description: 'With --agents, include hand-edited blocks in the review. Unbalanced markers require manual repair.' },
      '--dry-run': dry,
    },
  },
  check: {
    description: 'Inspect local BLE source and report static findings. Always verify actual behavior separately.',
    maxFindings: 100,
    actions: {
      inspect: action('read', 'check'),
      existing: action('read', 'check', '--brownfield'),
      intent: action('read', 'check', '--intent', '<intent>'),
    },
    arguments: {
      '--brownfield': { type: 'flag', description: 'Use the same checks for an existing app.' },
      '--intent': { type: 'string', enum: INTENTS, description: 'Require static evidence for this role. Repeat the check separately for each requested role.' },
    },
  },
  migrate: {
    description: 'Review minimal changes to a static HTML app. In JSON mode, applying them requires the reviewed digest.',
    actions: {
      review: action('read', 'migrate', '--dry-run'),
      apply: action('change', 'migrate', '--apply', '<sha256>'),
    },
    arguments: {
      '--dry-run': { ...dry, default: true },
      '--apply': { type: 'string', pattern: '^[0-9a-f]{64}$', from: 'review.sha256' },
      '--intent': { type: 'string', enum: INTENTS, description: 'Preserve the requested role in the follow-up check.' },
    },
  },
} as const;
