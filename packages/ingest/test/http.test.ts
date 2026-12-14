import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchText } from '../src/http';
import { TEST_USER_AGENT, context, fakeFetch, jsonResponse, textResponse } from './helpers';

const URL_UNDER_TEST = 'https://example.test/recalls.json';

afterEach(() => {
  vi.useRealTimers();
});

describe('http helper', () => {
  it('sends the RecallRadar User-Agent', async () => {
    let captured: RequestInit | undefined;
    const fetchImpl = fakeFetch(async (_input, init) => {
      captured = init;
      return textResponse('ok');
    });

    await fetchText(context(fetchImpl), URL_UNDER_TEST);

    expect(new Headers(captured?.headers).get('User-Agent')).toBe(TEST_USER_AGENT);
  });

  it('aborts when the timeout elapses', async () => {
    const fetchImpl = fakeFetch(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        }),
    );

    await expect(
      fetchText(context(fetchImpl, { timeoutMs: 5 }), URL_UNDER_TEST),
    ).rejects.toBeDefined();
  });

  it('retries 5xx at most twice and then throws', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const fetchImpl = fakeFetch(async () => {
      calls += 1;
      return jsonResponse({ error: 'down' }, 500);
    });

    const pending = fetchText(context(fetchImpl), URL_UNDER_TEST);
    const assertion = expect(pending).rejects.toThrow(/HTTP 500 for https:\/\/example\.test/);
    await vi.runAllTimersAsync();
    await assertion;

    expect(calls).toBe(3);
  });

  it('does not retry a non-retryable 4xx', async () => {
    let calls = 0;
    const fetchImpl = fakeFetch(async () => {
      calls += 1;
      return textResponse('bad request', 400);
    });

    await expect(fetchText(context(fetchImpl), URL_UNDER_TEST)).rejects.toThrow(/HTTP 400/);
    expect(calls).toBe(1);
  });

  it('retries a 500 and succeeds on the next attempt', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const fetchImpl = fakeFetch(async () => {
      calls += 1;
      return calls === 1 ? textResponse('down', 500) : textResponse('ok');
    });

    const pending = fetchText(context(fetchImpl), URL_UNDER_TEST);
    await vi.runAllTimersAsync();

    await expect(pending).resolves.toBe('ok');
    expect(calls).toBe(2);
  });

  it('redacts credential-like query parameters from errors', async () => {
    const fetchImpl = fakeFetch(async () => textResponse('nope', 403));

    const caught = await fetchText(
      context(fetchImpl),
      'https://example.test/recalls.json?api_key=super-secret',
    ).catch((error: unknown) => error);
    const message = caught instanceof Error ? caught.message : String(caught);

    expect(message).toContain('api_key=REDACTED');
    expect(message).not.toContain('super-secret');
  });

  it('never puts a response body in the error message', async () => {
    const fetchImpl = fakeFetch(async () => textResponse('secret-token-in-body', 403));

    await expect(fetchText(context(fetchImpl), URL_UNDER_TEST)).rejects.toThrow(
      /^HTTP 403 for https:\/\/example\.test\/recalls\.json$/,
    );
  });
});
