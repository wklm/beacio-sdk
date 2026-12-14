import { z } from 'zod';
import { curtainGattFix } from './tools/curtain-check.js';
import type { GrantIssue } from './tools/grants.js';

export const remediation = {
  curtain_model: 'Verify the exact Curtain or Curtain 3 model. For other hardware use the custom page and its own documented protocol.',
  curtain_gatt: curtainGattFix,
  unguarded_write: 'Check the command. Confirm actuator writes for the selected device and connection, and every critical write individually. Guard custom writes in the page. Supported profiles can use createWriteSession from @beacio/core/devices and session.send.',
  curtain_consent: 'Keep movement disabled until the user verifies the target and authorizes movement for this connection. Guard every motion packet.',
  curtain_readback: 'Read status after sending one movement. Verify a settled position. An acknowledgement alone cannot prove completion.',
  ambiguous: 'Trace each chooser and its service grants locally. Preserve existing filters and grants. Resolve dynamic options before editing.',
  existing_grant: 'Keep the reconnect path. Verify the saved grant covers the required services. Handle revoked access or an empty list with a fresh user tap.',
  dynamic_service: 'Check the runtime UUID against the device protocol. Only grant services actually used. Do not invent UUIDs.',
  blocked_service: 'Web Bluetooth excludes this service. Use the vendor’s supported path and keep the blocklist intact.',
  blocked_characteristic: 'Web Bluetooth excludes this characteristic. Use the vendor’s supported path and keep the blocklist intact.',
  invalid_service: 'Use a registry service name, numeric alias or full lowercase 128-bit UUID.',
  invalid_options: 'Choose nonempty filters or acceptAllDevices: true. Do not combine them.',
  missing_grant: 'Add only the listed service UUIDs to optionalServices. Select the device again from a fresh tap.',
  browser_message: 'When Bluetooth is missing in iPhone Safari, link to https://beacio.com/setup without forwarding the current URL.',
  syntax: 'Inspect this source manually. The local parser could not establish the BLE path.',
  no_ble: 'Inspect the actual client entry. No recognized Bluetooth operation was found.',
  too_large: 'Check a smaller client module. Source analysis is bounded.',
  unsupported_role: 'The requested capability was not found. Check the matching example and test it separately on the phone.',
  activation: 'Start requestDevice directly from the user tap, before awaiting getAvailability or other work.',
  incomplete: 'Some source could not be inspected. Check the relevant entry manually.',
  unverified_link: 'Trace this operation from the actual browser entry. Check the script URL, module imports or framework route and verify the built page.',
} satisfies Record<GrantIssue, string> & Record<string, string>;
export type FindingCode = keyof typeof remediation;

// Keep machine actions independent of terminal prose. Do not retry writes or
// actions whose outcome is unknown. A correction always requires local review.
const problems = {
  invalid_arguments: 'Check the command help or tool input schema. Use the listed fields and values.',
  unknown_profile: 'Choose a listed public profile or use app custom for a different protocol.',
  invalid_project: 'Use a public project ID from beacio preview list. Never pass a credential.',
  existing_project: 'Preserve the existing project. Run check here or create a separate directory.',
  project_error: 'Check access to project files and any changes before trying again.',
  issues_found: 'Resolve the error findings and check the same role again.',
  review_required: 'Preview the changes first. Get approval for all target files and use the exact review digest.',
  stale_review: 'Review the current files and get fresh approval for the new digest.',
  stale_guidance: 'Review the proposed project guidance update before applying it.',
  edited_guidance: 'Inspect the local edits. Include them in a new review with --force only if intended.',
  invalid_guidance: 'Repair the unmatched project instruction markers before a new preview.',
  unreadable: 'Inspect the entry file locally. Keep a copy and review changes manually.',
  too_many_scripts: 'Review this project manually. Automatic migration is bounded.',
  invalid_origin: 'Use the exact stable production HTTPS origin with a DNS hostname.',
  unsupported_method: 'Choose a documented method from the Web Bluetooth API reference.',
  internal_error: 'Stop and inspect local state before proceeding. No automatic retry.',
} as const;
export type Problem = keyof typeof problems;

const messages = { ...problems, ...remediation };
type Code = keyof typeof messages;
const codes = Object.keys(messages) as Array<Code>;
export const failureSchema = z.strictObject({
  code: z.enum(codes), message: z.string().min(1), retry: z.enum(['never', 'after-change', 'later']), docs_url: z.url(),
});
export function errorUrl(code: Code) {
  return 'https://beacio.com/docs-md/errors.md#' + code;
}

export function failureInfo(code: Code, message = String(messages[code])) {
  return {
    code, message, retry: code === 'internal_error' || code === 'blocked_service' || code === 'blocked_characteristic' ? 'never' : 'after-change',
    docs_url: errorUrl(code),
  } as const;
}

export function errorCatalog() {
  return codes.map(code => failureInfo(code));
}

// The preview and temporary sharing commands also have per-operation recovery
// actions. Keep them intact, especially when an upload could have landed.
export function diagnostic(code: string) {
  if (Object.hasOwn(messages, code)) {
    const { retry, docs_url } = failureInfo(code as Code);
    return { retry, docs_url };
  }
  return { retry: 'never', docs_url: 'https://beacio.com/docs-md/errors.md#delivery' };
}

export class UsageError extends Error {
  readonly code = 'invalid_arguments';
}
