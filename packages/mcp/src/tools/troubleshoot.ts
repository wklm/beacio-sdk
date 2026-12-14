import troubleshootData from '../data/troubleshoot.json' with { type: 'json' };
import { docsUrl, ToolInputError } from './_common.js';
import type { ToolDefinition } from './_common.js';

export const TOPICS = [
  'extension-not-detected',
  'device-disconnects',
  'gatt-operation-failed',
  'notifications-not-firing',
] as const;
type Topic = (typeof TOPICS)[number];

interface TroubleshootInput {
  topic: Topic;
}

interface TroubleshootOutput {
  checklist: Array<string>;
  common_fix: string;
  source_url: string;
}

type Entry = { checklist: Array<string>; common_fix: string };
const DATA = troubleshootData as Record<Topic, Entry>;

export function runTroubleshoot(input: TroubleshootInput): TroubleshootOutput {
  if (!TOPICS.includes(input.topic)) {
    throw new ToolInputError('invalid_arguments',
      `topic must be one of ${TOPICS.join(', ')}`,
    );
  }
  const entry = DATA[input.topic];
  return {
    checklist: entry.checklist,
    common_fix: entry.common_fix,
    source_url: docsUrl(`/troubleshooting/${input.topic}.md`),
  };
}

export const troubleshootTool: ToolDefinition<TroubleshootInput, TroubleshootOutput> = {
  name: 'beacio_troubleshoot',
  title: 'Beacio troubleshooting checklist',
  description:
    'Return a diagnostic checklist plus the single most common fix for one of four Beacio failure modes (extension-not-detected, device-disconnects, gatt-operation-failed, notifications-not-firing).',
  run: runTroubleshoot,
};
