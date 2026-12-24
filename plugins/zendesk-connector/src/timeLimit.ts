import { readIntegerEnv } from "./env.js";

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

/** How long one HTTP request to Zendesk may take, in milliseconds. */
export function requestTimeoutMs(): number {
  return readIntegerEnv(
    "ZENDESK_REQUEST_TIMEOUT_MS",
    DEFAULT_REQUEST_TIMEOUT_MS,
    1_000,
    300_000,
  );
}

/** Thrown when a request did not finish in time. */
export class TimeLimitError extends Error {
  constructor(readonly milliseconds: number) {
    super(`No complete response within ${milliseconds} ms.`);
    this.name = "TimeLimitError";
  }
}

/**
 * Runs one HTTP exchange and aborts it when it takes too long.
 *
 * The action has to read the response body itself, so that a server that
 * sends its headers and then stalls is covered as well.
 */
export async function withTimeLimit<T>(
  milliseconds: number,
  action: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), milliseconds);
  try {
    return await action(controller.signal);
  } catch (error) {
    if (controller.signal.aborted) throw new TimeLimitError(milliseconds);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
