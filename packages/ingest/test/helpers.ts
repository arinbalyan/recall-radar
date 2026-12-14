import type { FetchContext } from '../src/types';

export const TEST_USER_AGENT = 'RecallRadar/0.1 (+https://github.com/recallradar/recallradar)';
export const TEST_NOW = new Date('2026-12-14T00:00:00.000Z');

export type FetchHandler = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** An injected fetch with no network access. */
export function fakeFetch(handler: FetchHandler): typeof fetch {
  return ((input: RequestInfo | URL, init?: RequestInit) => handler(input, init)) as typeof fetch;
}

export function context(
  fetchImpl: typeof fetch,
  overrides: Partial<FetchContext> = {},
): FetchContext {
  return {
    fetch: fetchImpl,
    now: TEST_NOW,
    userAgent: TEST_USER_AGENT,
    ...overrides,
  };
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export function textResponse(body: string, status = 200): Response {
  return new Response(body, { status, headers: { 'content-type': 'text/plain' } });
}

export function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}
