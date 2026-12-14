import { BeacioError } from './errors';
import { MAX_TIMER_DELAY_MS } from './reconnect-options';

declare const positiveDuration: unique symbol;
type PositiveDurationMs = number & { readonly [positiveDuration]: true };

/** Parsed per operation: finite, above zero and at most MAX_TIMER_DELAY_MS; fractions are kept. */
export function parseTimeoutMs(timeoutMs: number | undefined): PositiveDurationMs | undefined {
  if (timeoutMs === undefined) {return undefined;}
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMER_DELAY_MS) {
    throw new BeacioError(
      'INVALID_PARAMETER',
      `Invalid timeoutMs: ${timeoutMs}. Must be a positive number of at most ${MAX_TIMER_DELAY_MS} ms.`,
    );
  }
  return timeoutMs as PositiveDurationMs;
}

export async function withOptionalTimeout<T>(
  operation: Promise<T>, timeoutMs: PositiveDurationMs | undefined, message: string,
): Promise<T> {
  if (timeoutMs === undefined) {return operation;}

  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<T>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new BeacioError('TIMEOUT', message));
    }, timeoutMs);
  });

  try {
    return await Promise.race([operation, timeoutPromise]);
  } finally {
    if (timeoutId !== null) {clearTimeout(timeoutId);}
  }
}

