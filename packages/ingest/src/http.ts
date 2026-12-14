import type { FetchContext } from './types';

/** Request timeout when the caller does not configure one. */
export const DEFAULT_TIMEOUT_MS = 15_000;

/** Retries after the first attempt (three attempts at most). */
export const MAX_RETRIES = 2;

/** First backoff delay; doubled after every retry. */
const BASE_BACKOFF_MS = 500;

const REDACTED_PARAMS = ['api_key', 'apikey', 'key', 'token', 'access_token'];

/** URLs may carry credentials in query parameters; never echo those. */
function displayUrl(url: string): string {
  try {
    const parsed = new URL(url);
    for (const name of REDACTED_PARAMS) {
      if (parsed.searchParams.has(name)) parsed.searchParams.set(name, 'REDACTED');
    }
    return parsed.toString();
  } catch {
    return url;
  }
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
  ) {
    super(`HTTP ${status} for ${displayUrl(url)}`);
    this.name = 'HttpError';
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isAbortError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const name = (error as { name?: unknown }).name;
  return name === 'AbortError' || name === 'TimeoutError';
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

function backoffMs(attempt: number): number {
  return BASE_BACKOFF_MS * 2 ** attempt;
}

/**
 * One request with a timeout, the RecallRadar User-Agent, and bounded retries.
 * Retries only 429/5xx and network failures; other 4xx responses fail at once.
 * Error messages carry the status and URL, never the response body.
 */
async function request(ctx: FetchContext, url: string, init?: RequestInit): Promise<Response> {
  const timeoutMs = ctx.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  for (let attempt = 0; ; attempt += 1) {
    const headers = new Headers(init?.headers);
    headers.set('User-Agent', ctx.userAgent);

    try {
      const response = await ctx.fetch(url, {
        ...init,
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (response.ok) return response;

      if (isRetryableStatus(response.status) && attempt < MAX_RETRIES) {
        await sleep(backoffMs(attempt));
        continue;
      }
      throw new HttpError(response.status, url);
    } catch (error) {
      if (error instanceof HttpError || isAbortError(error)) throw error;
      if (attempt < MAX_RETRIES) {
        await sleep(backoffMs(attempt));
        continue;
      }
      const detail = error instanceof Error ? error.message : 'unknown error';
      throw new Error(`Network error for ${displayUrl(url)}: ${detail}`, { cause: error });
    }
  }
}

/** Fetch a URL as text with the shared timeout, User-Agent and retry policy. */
export async function fetchText(
  ctx: FetchContext,
  url: string,
  init?: RequestInit,
): Promise<string> {
  const response = await request(ctx, url, init);
  return response.text();
}

/** Fetch and parse JSON. Parse errors name the URL only, never the body. */
export async function fetchJson<T>(ctx: FetchContext, url: string, init?: RequestInit): Promise<T> {
  const text = await fetchText(ctx, url, init);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Invalid JSON from ${displayUrl(url)}`);
  }
}
