import { readIntegerEnv } from "./env.js";
import { ZendeskOAuth, getConfig, type ZendeskConfig } from "./auth.js";
import { errorMessage } from "./errors.js";
import { safeJson } from "./json.js";
import { isCollectionEnvelope, isObjectEnvelope } from "./responseSchemas.js";
import {
  TimeLimitError,
  requestTimeoutMs as readRequestTimeoutMs,
  withTimeLimit,
} from "./timeLimit.js";
import { PACKAGE_VERSION } from "./version.js";

const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_MAX_RETRY_DELAY_MS = 10_000;

const WRITE_MAY_HAVE_HAPPENED =
  "The change may still have been made, and the connector did not send it again. Check in Zendesk before you repeat it.";

/** Fixed message for a successful response whose body fails envelope validation. */
export const INVALID_ENVELOPE_MESSAGE =
  "Zendesk API returned an unexpected response payload";

export interface ZendeskRequestOptions {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  /**
   * Optional response envelope validation (issue #50). When set, a
   * successful response body must be a JSON object whose property with
   * this name is an array of object records; anything else fails with a
   * fixed ZendeskError. Callers that do not set it keep the previous
   * unvalidated behavior.
   */
  collection?: string;
  /**
   * Optional response envelope validation (issue #50). When set, a
   * successful response body must be a JSON object whose property with
   * this name is an object record; anything else fails with a fixed
   * ZendeskError. Callers that do not set it keep the previous
   * unvalidated behavior.
   */
  object?: string;
}

export class ZendeskError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "ZendeskError";
  }
}

export class ZendeskClient {
  readonly auth: ZendeskOAuth;
  readonly config: ZendeskConfig;

  constructor(
    config: ZendeskConfig = getConfig(),
    private readonly fetcher: typeof fetch = globalThis.fetch,
    private readonly sleep: (milliseconds: number) => Promise<void> = delay,
    private readonly maxRetries = readIntegerEnv(
      "ZENDESK_MAX_RETRIES",
      DEFAULT_MAX_RETRIES,
      0,
      5,
    ),
    private readonly maxRetryDelayMs = readIntegerEnv(
      "ZENDESK_MAX_RETRY_DELAY_MS",
      DEFAULT_MAX_RETRY_DELAY_MS,
      0,
      60_000,
    ),
    private readonly requestTimeoutMs = readRequestTimeoutMs(),
  ) {
    this.config = config;
    this.auth = new ZendeskOAuth(config, fetcher, requestTimeoutMs);
  }

  get baseUrl(): string {
    return this.config.baseUrl;
  }

  async request<T>(
    path: string,
    options: ZendeskRequestOptions = {},
  ): Promise<T> {
    const url = new URL(`/api/v2${path}`, this.config.baseUrl);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }

    const serializedBody =
      options.body === undefined ? undefined : JSON.stringify(options.body);
    const method = options.method ?? "GET";
    let refreshed = false;
    let retries = 0;

    while (true) {
      // The token comes first, outside the time limit of this request: it has
      // a limit of its own, and its failure means this request was not sent.
      const accessToken = await this.auth.getAccessToken(refreshed);
      const { response, text, retryAfterMs } = await this.withRequestLimit(
        method,
        async (signal) => {
          const response = await this.fetcher(url, {
            method,
            headers: {
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": "application/json",
              Accept: "application/json",
              "User-Agent": `abd-enterprises-zendesk-mcp/${PACKAGE_VERSION}`,
            },
            body: serializedBody,
            signal,
          });
          // A 401 or a 429 is a refusal, so sending the request again is safe
          // for a write too. Its body is not needed.
          if (response.status === 401 && this.auth.canRefresh() && !refreshed) {
            return { response, text: "", retryAfterMs: 0 };
          }
          if (response.status === 429 && retries < this.maxRetries) {
            const retryAfterMs = getRetryDelayMs(response);
            if (retryAfterMs <= this.maxRetryDelayMs) {
              return { response, text: "", retryAfterMs };
            }
          }
          return { response, text: await response.text() };
        },
      );

      if (retryAfterMs !== undefined) {
        if (response.status === 401) {
          refreshed = true;
        } else {
          retries += 1;
          await this.sleep(retryAfterMs);
        }
        continue;
      }

      const payload = text ? safeJson(text) : undefined;
      if (!response.ok) {
        throw new ZendeskError(
          `Zendesk API request failed: HTTP ${response.status} ${response.statusText}`,
          response.status,
          {
            response: payload ?? text,
            retryAfterSeconds: getRetryAfterSeconds(response),
            rateLimitRemaining:
              response.headers.get("ratelimit-remaining") ??
              response.headers.get("x-rate-limit-remaining"),
            rateLimitResetSeconds: response.headers.get("ratelimit-reset"),
          },
        );
      }

      // Response-envelope validation runs only here, after retry, OAuth
      // refresh and HTTP-error handling, and only for successful
      // responses. The payload itself is returned untouched so unknown
      // envelope and record fields stay opaque to the connector. A
      // malformed successful write is not retried: the write may already
      // have gone through upstream.
      if (
        (options.collection !== undefined &&
          !isCollectionEnvelope(payload, options.collection)) ||
        (options.object !== undefined &&
          !isObjectEnvelope(payload, options.object))
      ) {
        throw new ZendeskError(INVALID_ENVELOPE_MESSAGE);
      }

      return payload as T;
    }
  }

  /**
   * Runs one attempt under the time limit.
   *
   * An attempt that runs out of time is never repeated here. Zendesk may have
   * carried out a write whose answer did not arrive, and a second create or
   * comment would be a duplicate, so the error says to look first.
   */
  private async withRequestLimit<T>(
    method: string,
    attempt: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    try {
      return await withTimeLimit(this.requestTimeoutMs, attempt);
    } catch (error) {
      if (!(error instanceof TimeLimitError)) {
        if (method === "GET") throw error;
        throw new ZendeskError(
          `Zendesk API request failed before a complete response arrived: ${errorMessage(error)}. ${WRITE_MAY_HAVE_HAPPENED}`,
        );
      }
      throw new ZendeskError(
        `Zendesk API request timed out: no complete response within ${this.requestTimeoutMs} ms. ` +
          (method === "GET"
            ? "Nothing was changed. Try again, or raise ZENDESK_REQUEST_TIMEOUT_MS."
            : WRITE_MAY_HAVE_HAPPENED),
      );
    }
  }
}

function getRetryDelayMs(response: Response): number {
  return Math.max(0, Math.ceil(getRetryAfterSeconds(response) * 1000));
}

function getRetryAfterSeconds(response: Response): number {
  const retryAfter = response.headers.get("retry-after");
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds)) return Math.max(0, seconds);

    const date = Date.parse(retryAfter);
    if (Number.isFinite(date)) return Math.max(0, (date - Date.now()) / 1000);
  }

  const reset = Number(response.headers.get("ratelimit-reset"));
  return Number.isFinite(reset) ? Math.max(0, reset) : 1;
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
