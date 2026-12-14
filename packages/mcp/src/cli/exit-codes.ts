// Cloudflare preview tests import the CLI from source before the SDK is built.
// Keep this contract independent of the BLE diagnostics and their SDK types.
export const exitCodes = { success: 0, failure: 1, usage: 2 } as const;

export function failureExit(code: string) {
  return ['invalid_arguments', 'unknown_profile', 'invalid_project'].includes(code) ? exitCodes.usage : exitCodes.failure;
}
