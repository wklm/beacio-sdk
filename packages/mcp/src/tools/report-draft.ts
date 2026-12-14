import { createRequire } from 'node:module';
import type { EN_STRINGS as CoreStrings } from '@beacio/core/detect';
import { z } from 'zod';
import contract from '../data/report-fields.json' with { type: 'json' };
import { docsUrl, ToolInputError } from './_common.js';
import { TOPICS } from './troubleshoot.js';

const browsers = ['Safari', 'Chrome', 'Chromium', 'Firefox', 'Edge', 'Opera', 'Brave', 'Samsung Internet'];
const systems = ['iOS', 'iPadOS', 'macOS', 'Android', 'Windows', 'Linux', 'ChromeOS', 'visionOS'];
const stages = [
  'setup', 'permission', 'chooser', 'scan', 'nearby', 'connect', 'discover', 'read', 'write', 'notify',
  'disconnect', 'reconnect', 'background', 'alerts', 'beacons', 'programs', 'peripheral',
  'live-activity', 'lock-screen', 'stop', 'registration', 'preview', 'other',
];
const actions = [
  'check-setup', 'check-permissions', 'check-protocol', 'check-grants', 'check-device-state',
  'test-on-phone', 'verify-stop', 'review-docs', 'review-guide', 'review-findings', 'contact-support', 'other',
];

const documentation = [
  'https://beacio.com/docs',
  ...[
    'quickstart', 'api-reference', 'premium', 'recipes', 'conformance', 'white-label', 'errors',
    'ways-to-use-web-bluetooth-on-iphone', 'identify-bluetooth-device', 'is-web-bluetooth-supported-in-safari',
    'quickstart-angular', 'quickstart-html', 'quickstart-next', 'quickstart-react', 'quickstart-svelte', 'quickstart-vue',
    'bluetooth-background-iphone', 'bluetooth-curtains-iphone', 'bluetooth-lights-iphone', 'bluetooth-locks-iphone',
    'bluetooth-peripheral-iphone', ...TOPICS.map(topic => 'troubleshooting/' + topic),
  ].map(page => docsUrl(page + '.md')),
];

function option(description: string) {
  return z.string().optional().describe(description);
}

export const reportInput = z.object({
  docs_url: option('Public beacio.com docs URL without query or fragment. Never pass the app URL.'),
  beacio_version: option('Observed numeric beacio version, e.g. 2.2.4. Omit when unknown.'),
  browser: option('Name and optional numeric version, e.g. Safari 26.1. Choose from ' + browsers.join(', ') + '.'),
  os: option('Name and optional numeric version, e.g. iOS 26.1. Choose from ' + systems.join(', ') + '.'),
  stage: option('Choose one of ' + stages.join(', ') + '.'),
  error_code: option('Stable SDK code from beacio://errors or https://beacio.com/docs-md/errors.md, e.g. CONNECTION_TIMEOUT. Omit exception text.'),
  next_action: option('Choose one of ' + actions.join(', ') + '.'),
});

export const reportOutput = z.object({
  status: z.literal('draft'),
  fields: reportInput.required(),
  draft: z.string(),
  issue_url: z.url(),
  privacy: z.literal(contract.privacy),
  requires_approval: z.strictObject({ open_issue_url: z.literal(true), submit_issue: z.literal(true) }),
  submitted: z.literal(false),
});

const unknownValue = 'unknown';
const version = /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){0,2}$/;

function platform(raw: string | undefined, names: Array<string>) {
  const value = raw?.trim().toLowerCase() ?? '';
  const name = names.find(item => value === item.toLowerCase() || value.startsWith(item.toLowerCase() + ' '));
  if (!name) {return unknownValue;}
  const number = value.slice(name.length).trim();
  if (!number) {return name;}
  return version.test(number) ? name + ' ' + number : unknownValue;
}

function choice(raw: string | undefined, choices: Array<string>) {
  const key = raw?.trim().toLowerCase().replaceAll(/[ _]/g, '-');
  return choices.find(value => value === key) ?? unknownValue;
}

// Keep the tool catalog loadable in a source checkout before the SDK has been built.
const require = createRequire(import.meta.url);
function errorCode(raw?: string) {
  if (!raw) {return unknownValue;}
  const { EN_STRINGS } = require('@beacio/core/detect') as { EN_STRINGS: typeof CoreStrings };
  const key = raw.trim().toUpperCase();
  return Object.keys(EN_STRINGS.error.titles).find(code => code === key) ?? unknownValue;
}

function redact(input: z.infer<typeof reportInput>): Record<keyof typeof contract.labels, string> {
  // Match complete known pages. Even a path on the docs host can contain private data.
  const page = input.docs_url?.split(/[?#]/, 1)[0].trim();
  const release = input.beacio_version?.trim();
  return {
    docs_url: documentation.find(url => url === page) ?? unknownValue,
    beacio_version: release?.includes('.') && version.test(release) ? release : unknownValue,
    browser: platform(input.browser, browsers),
    os: platform(input.os, systems),
    stage: choice(input.stage, stages),
    error_code: errorCode(input.error_code),
    next_action: choice(input.next_action, actions),
  };
}

export const reportDraftTool = {
  name: 'beacio_report_draft',
  title: 'Preview a redacted beacio problem report',
  description: 'Prepare a local draft from known facts. Unsupported or missing values become unknown. ' +
    contract.privacy + ' Opening the link sends the draft to GitHub. Ask before opening or submitting.',
  run(input: unknown): z.infer<typeof reportOutput> {
    const parsed = reportInput.safeParse(input);
    if (!parsed.success) {throw new ToolInputError('invalid_arguments', 'Use only the optional text fields in the report schema.');}
    const fields = redact(parsed.data);
    const keys = Object.keys(contract.labels) as Array<keyof typeof contract.labels>;
    const draft = keys.map(key => '- ' + contract.labels[key] + ' · ' + fields[key]).join('\n');
    const issue = new URL('https://github.com/wklm/beacio-sdk/issues/new');
    const title = ['beacio BLE problem', fields.stage, fields.error_code].filter(part => part !== unknownValue).join(' · ');
    issue.search = new URLSearchParams({ template: 'beacio-report.yml', title, ...fields }).toString();
    return {
      status: 'draft', fields, draft, issue_url: issue.href, privacy: contract.privacy,
      requires_approval: { open_issue_url: true, submit_issue: true }, submitted: false,
    };
  },
};
