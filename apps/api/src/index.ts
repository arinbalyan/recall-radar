import { SOURCE_ADAPTERS, type FetchContext, type SourceAdapter } from '@recallradar/ingest';
import type { D1Database } from '@recallradar/db';
import { createApp } from './app';
import { runIngest, type IngestSummary, type PipelineStore } from './pipeline';
import { createAppDeps, createPipelineStore } from './runtime';

/** Descriptive User-Agent required by every source (AGENTS.md). */
export const USER_AGENT = 'RecallRadar/0.1.0 (+https://github.com/recallradar/recallradar)';

/** Worker bindings: one D1 database plus the optional openFDA rate-limit key. */
export interface Env {
  DB: D1Database;
  OPENFDA_API_KEY?: string;
}

/** Overrides for `handleScheduled`, so cron tests need no D1 or network. */
export interface ScheduledDeps {
  adapters?: readonly SourceAdapter[];
  store?: PipelineStore;
  fetch?: typeof fetch;
  now?: Date;
}

/**
 * The daily ingest as a plain function. Production calls it from the cron
 * handler; tests call it with fake adapters and an in-memory store.
 *
 * Manual trigger during development:
 * `wrangler dev --test-scheduled` then `curl "http://localhost:8787/__scheduled?cron=0+6+*+*+*"`.
 * There is intentionally no admin HTTP route.
 */
export async function handleScheduled(env: Env, deps: ScheduledDeps = {}): Promise<IngestSummary> {
  const adapters = deps.adapters ?? SOURCE_ADAPTERS;
  const store = deps.store ?? createPipelineStore(env.DB);
  const ctx: FetchContext = {
    fetch: deps.fetch ?? fetch,
    now: deps.now ?? new Date(),
    userAgent: USER_AGENT,
    ...(env.OPENFDA_API_KEY !== undefined ? { openFdaApiKey: env.OPENFDA_API_KEY } : {}),
  };
  return runIngest({ adapters, ctx, store });
}

/** Cloudflare module worker: public API plus the daily cron ingest. */
export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Response | Promise<Response> {
    return createApp(createAppDeps(env.DB)).fetch(request, env, ctx);
  },

  scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): void {
    ctx.waitUntil(handleScheduled(env));
  },
};
