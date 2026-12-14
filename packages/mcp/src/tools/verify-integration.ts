import type { BeacioPeripheralCharacteristicProperty } from '@beacio/core';
import { z } from 'zod';
import { docsUrl, ToolInputError } from './_common.js';
import { FRAMEWORKS, INTENTS, PACKAGE_MANAGERS, validateStack } from './install-plan.js';
import type { Intent } from './install-plan.js';
import { analyzeSource, finding, findingSchema, MAX_SOURCE_SIZE, operation, recordFinding } from './source-analysis.js';
import type { Analysis, Operation } from './source-analysis.js';

export const verifySchema = z.object({
  framework: z.enum(FRAMEWORKS).optional(),
  package_manager: z.enum(PACKAGE_MANAGERS).optional(),
  mode: z.enum(['greenfield', 'brownfield']).optional().describe('Use brownfield for an existing app.'),
  source: z.string().min(1).max(MAX_SOURCE_SIZE).optional().describe('Optional redacted JS, TS or HTML snippet. Omit for local CLI instructions. Keep user records, device identifiers, readings, keys and credentials out.'),
  format: z.enum(['html', 'js', 'jsx', 'ts', 'tsx', 'vue', 'svelte']).optional(),
  intent: z.enum(INTENTS).optional().describe('Optional capability to check separately from foreground support.'),
});

function receipt<T extends 'central' | 'phone' | 'subscribed_central'>(receiver: T) {
  return z.strictObject({ receiver: z.literal(receiver), evidence: z.literal('expected_bytes') });
}

const peripheralSchema = z.strictObject({
  status: z.literal('not_run'),
  when_requested: z.strictObject({
    read: receipt('central'), write: receipt('phone'), writeWithoutResponse: receipt('phone'),
    notify: receipt('subscribed_central'), indicate: receipt('subscribed_central'),
  } satisfies Record<BeacioPeripheralCharacteristicProperty, z.ZodType>),
  stop: z.strictObject({ exchange: z.string().min(1), peer: z.string().min(1), advertising: z.string().min(1) }),
});

/** A plan for a second device. No source check can establish a receipt. */
export function peripheralChecks(intent: Intent | undefined, operations: ReadonlyArray<Operation>) {
  if (intent !== 'peripheral' && !operations.includes('peripheral')) {return {};}
  return {
    peripheral_checks: {
      status: 'not_run',
      when_requested: {
        read: { receiver: 'central', evidence: 'expected_bytes' },
        write: { receiver: 'phone', evidence: 'expected_bytes' },
        writeWithoutResponse: { receiver: 'phone', evidence: 'expected_bytes' },
        notify: { receiver: 'subscribed_central', evidence: 'expected_bytes' },
        indicate: { receiver: 'subscribed_central', evidence: 'expected_bytes' },
      },
      stop: {
        exchange: 'Check the app stops new sends and ignores incoming commands even while a peer stays connected. Queued updates can remain.',
        peer: 'Unsubscribe where applicable and disconnect the test central. Confirm the session ended on the central.',
        advertising: 'Check the phone reports inactive. After disconnect, scan from the central for any remaining advertisements of the test service.',
      },
    } satisfies z.infer<typeof peripheralSchema>,
  };
}

export const verifyOutput = z.object({
  status: z.enum(['checklist', 'review', 'issues_found', 'static_only']),
  operations: z.array(operation),
  findings: z.array(findingSchema),
  truncated: z.boolean().optional(),
  checks: z.array(z.object({
    id: z.string(), description: z.string(), command: z.string(), argv: z.array(z.string()), expect: z.string(), required: z.boolean(),
  })),
  peripheral_checks: peripheralSchema.optional(),
  pass_criteria: z.string(),
  source_url: z.url(),
});

const required: Record<Intent, Array<Operation>> = {
  connect: ['central', 'sdk'], background: ['connection'], nearby: ['scan'], beacons: ['beacons'], alerts: ['notifications'],
  peripheral: ['peripheral'], programs: ['programs'], 'lock-screen': ['central', 'sdk'],
};

/** Use the same evidence for an MCP snippet and operations across a local project. */
export function checkIntent(intent: Intent, operations: ReadonlyArray<Operation>) {
  if (!required[intent].some(op => operations.includes(op))) {return finding('unsupported_role');}
}

export function runVerifyIntegration(input: z.infer<typeof verifySchema> = {}): z.infer<typeof verifyOutput> {
  validateStack(input);
  const { source, intent } = input;
  if (intent !== undefined && !INTENTS.includes(intent)) {throw new ToolInputError('invalid_arguments', 'Choose a supported BLE intent.');}
  const format = input.format ?? (source && /^\s*</.test(source) ? 'html' : 'js');
  const report: Analysis = source ? analyzeSource(source, 'client.' + format) : { operations: [], findings: [], edits: [] };
  const { operations, findings } = report;
  if (source && !operations.length && !findings.length) {recordFinding(report, finding('no_ble'));}
  const missing = source && intent ? checkIntent(intent, operations) : undefined;
  if (missing) {recordFinding(report, missing);}
  const argv = ['beacio', 'check', ...(input.mode === 'brownfield' ? ['--brownfield'] : []),
    ...(intent ? ['--intent', intent] : []), '--json'];
  return {
    status: !source ? 'checklist' : findings.some(f => f.severity === 'error') ? 'issues_found' : findings.length ? 'review' : 'static_only',
    operations, findings, ...(report.omitted ? { truncated: true } : {}),
    checks: [{
      id: 'local_source', command: argv.join(' '), argv, required: false,
      description: 'Use the same installed @beacio/mcp release and run its beacio binary from the app root with argv.slice(1). Keep your existing build and tests.',
      expect: 'Review unresolved dynamic options and verify each role. A package, import or setup banner alone cannot demonstrate a working BLE operation.',
    }],
    ...peripheralChecks(intent, operations),
    pass_criteria: 'Static analysis cannot verify a device. Test the HTTPS site in Safari with beacio enabled. Confirm each requested operation, such as a live reading, an actual alert or the expected bytes on the receiving device. Discovery, subscription and local send results alone cannot prove delivery. Exercise cancellation, disconnect, return and Stop. Label simulated, blocked and verified features separately.',
    source_url: docsUrl('/quickstart.md'),
  };
}

export const verifyIntegrationTool = {
  name: 'beacio_verify_integration',
  title: 'Check a BLE web app before phone testing',
  description: 'Return a local checklist or typed static findings for a redacted snippet. Check service grants and requested background or peripheral features. Does not read the repository, run commands or claim hardware verification.',
  run: runVerifyIntegration,
};
