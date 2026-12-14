import policy from '../data/agent-guidance.json' with { type: 'json' };
import specData from '../data/spec.json' with { type: 'json' };
import { docsUrl, ToolInputError } from './_common.js';
import type { ToolDefinition } from './_common.js';

interface SpecCitationInput {
  method: string;
}

interface SpecCitationOutput {
  spec_url: string;
  summary: string;
  caveats: Array<string>;
  source_url: string;
}

type SpecFile = {
  spec_base_url: string;
  methods: Record<string, { fragment: string; section: string; summary: string; caveats: Array<string> }>;
};

const DATA = specData as SpecFile;

export function runSpecCitation(input: SpecCitationInput): SpecCitationOutput {
  if (typeof input.method !== 'string' || input.method.trim() === '') {
    throw new ToolInputError('invalid_arguments', 'method must be a non-empty string');
  }
  const entry = DATA.methods[input.method];
  if (!Object.hasOwn(DATA.methods, input.method) || !entry) {
    const known = Object.keys(DATA.methods).join(', ');
    throw new ToolInputError('unsupported_method',
      `Unknown method. Supported methods · ${known}`,
    );
  }
  return {
    spec_url: `${DATA.spec_base_url}${entry.fragment}`,
    summary: entry.summary,
    caveats: input.method === 'BluetoothRemoteGATTCharacteristic.writeValue'
      ? [...entry.caveats, policy.consent] : entry.caveats,
    source_url: docsUrl('/api-reference.md', entry.section),
  };
}

export const specCitationTool: ToolDefinition<SpecCitationInput, SpecCitationOutput> = {
  name: 'beacio_spec_citation',
  title: 'WebBluetooth spec citation',
  description:
    'Return the W3C Web Bluetooth spec URL, a one-paragraph summary, and implementation caveats for a specific method (e.g. navigator.bluetooth.requestDevice).',
  run: runSpecCitation,
};
