import { RETRIABLE_CODES } from '../../../src/error-taxonomy';
import type { BeacioErrorCode } from '../../../src/error-taxonomy';

/**
 * A BeacioError-SHAPED object. The presenter consumes errors STRUCTURALLY
 * (anything with `.code` / `.message` / `.suggestion` / `.isRetriable`), so this
 * builds the shape a host page might hand it rather than importing the class.
 */
export class BeacioError extends Error {
  readonly code: BeacioErrorCode;
  readonly suggestion: string;
  readonly isRetriable: boolean;
  constructor(code: BeacioErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'BeacioError';
    this.code = code;
    this.suggestion = message ?? `suggestion:${code}`;
    this.isRetriable = RETRIABLE_CODES.has(code);
  }
}

export const CARD_ID = 'beacio-error';

export function cardEl(): HTMLElement | null {
  return document.getElementById(CARD_ID);
}

export function removeCard(): void {
  cardEl()?.remove();
}

