import {
  SOURCE_IDS,
  productCategorySchema,
  severitySchema,
  sourceIdSchema,
  type Recall,
} from '@recallradar/core';
import { decodeCursor, type ListRecallsOptions, type ListRecallsResult, type SourceHealth } from '@recallradar/db';
import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { z } from 'zod';
import { buildIndex, SHARD_SIZE } from './index-data';

/** Service identity reported by `/health`. */
export const SERVICE_NAME = 'recallradar-api';
export const API_VERSION = '0.1.0';

/** Only the data access the routes need; tests inject in-memory fakes. */
export interface AppDeps {
  listRecalls(options: ListRecallsOptions): Promise<ListRecallsResult>;
  getRecall(id: string): Promise<Recall | null>;
  listAllRecalls(): Promise<Recall[]>;
  getSourceHealth(): Promise<SourceHealth[]>;
}

/** Per-source health row as exposed publicly. `never` means no run recorded yet. */
export interface HealthSource {
  source: string;
  status: 'never' | 'running' | 'ok' | 'error';
  lastRunAt: string | null;
  counts: Record<string, number> | null;
  error: string | null;
}

export interface HealthResponse {
  ok: boolean;
  service: string;
  version: string;
  sources: HealthSource[];
}

const RECALLS_CACHE = 'public, max-age=60';
const RECALL_CACHE = 'public, max-age=60';
const MANIFEST_CACHE = 'public, max-age=300';
const SHARD_CACHE = 'public, max-age=31536000, immutable';
const HEALTH_CACHE = 'public, max-age=60';

const listQuerySchema = z.object({
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100),
  source: sourceIdSchema.optional(),
  category: productCategorySchema.optional(),
  severity: severitySchema.optional(),
  q: z.string().trim().max(200).optional(),
});

function errorBody(code: string, message: string) {
  return { error: { code, message } };
}

function apiError(c: Context, status: 400 | 404 | 405 | 500, code: string, message: string) {
  return c.json(errorBody(code, message), status);
}

function jsonWithHeaders<T>(
  c: Context,
  body: T,
  status: 200,
  cacheControl: string,
  etag?: string,
) {
  c.header('Cache-Control', cacheControl);
  if (etag !== undefined) c.header('ETag', etag);
  return c.json(body, status);
}

function notModified(c: Context, etag: string, cacheControl: string) {
  c.header('Cache-Control', cacheControl);
  c.header('ETag', etag);
  return c.body(null, 304);
}

/** Strong comparison of an `If-None-Match` header against one ETag. */
export function matchesEtag(header: string | undefined, etag: string): boolean {
  if (header === undefined) return false;
  return header.split(',').some((candidate) => {
    const value = candidate.trim().replace(/^W\//, '');
    return value === '*' || value === etag;
  });
}

/** Collapse an error to one bounded line: no stack traces, no payloads. */
function safeError(value: string | null): string | null {
  if (value === null || value === '') return null;
  return value.replace(/\s+/g, ' ').slice(0, 500);
}

function healthSource(source: string, row: SourceHealth | undefined): HealthSource {
  if (row === undefined) {
    return { source, status: 'never', lastRunAt: null, counts: null, error: null };
  }
  return {
    source,
    status: row.status,
    lastRunAt: row.finishedAt ?? row.startedAt,
    counts: row.counts,
    error: safeError(row.error),
  };
}

/** Build the Hono app over injected dependencies; no D1 or network is required. */
export function createApp(deps: AppDeps): Hono {
  const app = new Hono();

  app.use(
    '*',
    cors({
      origin: '*',
      allowMethods: ['GET', 'OPTIONS'],
      allowHeaders: ['If-None-Match', 'Content-Type'],
      maxAge: 86_400,
    }),
  );

  app.get('/v1/recalls', async (c) => {
    const query = c.req.query();
    const parsed = listQuerySchema.safeParse({ ...query, limit: query.limit ?? 25 });
    if (!parsed.success) {
      const message = parsed.error.issues
        .map((issue) => `${issue.path.join('.') || 'query'}: ${issue.message}`)
        .join('; ');
      return apiError(c, 400, 'invalid_query', message);
    }

    if (parsed.data.cursor !== undefined) {
      try {
        decodeCursor(parsed.data.cursor);
      } catch {
        return apiError(c, 400, 'invalid_query', 'cursor: malformed recall cursor');
      }
    }

    const q = parsed.data.q?.trim();
    const options: ListRecallsOptions = {
      limit: parsed.data.limit,
      ...(parsed.data.cursor !== undefined ? { cursor: parsed.data.cursor } : {}),
      ...(parsed.data.source !== undefined ? { source: parsed.data.source } : {}),
      ...(parsed.data.category !== undefined ? { category: parsed.data.category } : {}),
      ...(parsed.data.severity !== undefined ? { severity: parsed.data.severity } : {}),
      ...(q !== undefined && q !== '' ? { q } : {}),
    };

    try {
      const page = await deps.listRecalls(options);
      c.header('Cache-Control', RECALLS_CACHE);
      return c.json(page);
    } catch (error) {
      if (error instanceof RangeError) {
        return apiError(c, 400, 'invalid_query', error.message);
      }
      throw error;
    }
  });

  app.get('/v1/recalls/:id', async (c) => {
    const recall = await deps.getRecall(c.req.param('id'));
    if (recall === null) return apiError(c, 404, 'not_found', 'Recall not found');
    return jsonWithHeaders(c, recall, 200, RECALL_CACHE);
  });

  app.get('/v1/index/manifest', async (c) => {
    const { manifest } = buildIndex(await deps.listAllRecalls());
    const etag = `"${manifest.version}"`;
    if (matchesEtag(c.req.header('if-none-match'), etag)) {
      return notModified(c, etag, MANIFEST_CACHE);
    }
    return jsonWithHeaders(c, manifest, 200, MANIFEST_CACHE, etag);
  });

  app.get('/v1/index/shards/:id', async (c) => {
    const shardId = c.req.param('id');
    const { shards } = buildIndex(await deps.listAllRecalls(), SHARD_SIZE);
    const shard = shards.get(shardId);
    if (shard === undefined) return apiError(c, 404, 'not_found', 'Index shard not found');

    const etag = `"${shardId}"`;
    if (matchesEtag(c.req.header('if-none-match'), etag)) {
      return notModified(c, etag, SHARD_CACHE);
    }
    return jsonWithHeaders(c, shard, 200, SHARD_CACHE, etag);
  });

  app.get('/health', async (c) => {
    const rows = await deps.getSourceHealth();
    const bySource = new Map(rows.map((row) => [row.source, row]));
    const sources = SOURCE_IDS.map((source) => healthSource(source, bySource.get(source)));
    const body: HealthResponse = {
      ok: sources.every((source) => source.status !== 'error'),
      service: SERVICE_NAME,
      version: API_VERSION,
      sources,
    };
    return jsonWithHeaders(c, body, 200, HEALTH_CACHE);
  });

  // The API is read-only: every other method is rejected without touching data.
  app.on(['POST', 'PUT', 'PATCH', 'DELETE'], '*', (c) =>
    apiError(c, 405, 'method_not_allowed', 'The recall API is read-only; use GET'),
  );

  app.notFound((c) => apiError(c, 404, 'not_found', 'Route not found'));

  app.onError((error, c) => {
    // Message only: never a stack trace, request body or source payload.
    console.error(`[api] unhandled error: ${error.message}`);
    return apiError(c, 500, 'internal_error', 'Internal server error');
  });

  return app;
}
