import {
  recallDraftSchema,
  type Recall,
  type RecallDraft,
  type SourceId,
} from '@recallradar/core';
import {
  decodeCursor,
  encodeCursor,
  type ListRecallsOptions,
  type ListRecallsResult,
  type SourceHealth,
  type SourceRecordUpsert,
  type SourceRecordWriteResult,
} from '@recallradar/db';
import type { FetchContext, IngestResult, SourceAdapter } from '@recallradar/ingest';
import type { AppDeps } from '../src/app';
import type { PipelineStore } from '../src/pipeline';

/** A complete canonical recall with deterministic defaults. */
export function makeRecall(overrides: Partial<Recall> = {}): Recall {
  return {
    id: 'r_0000000000000001',
    dedupeKey: 'acme|blender|blender|2024-W23',
    title: 'Acme blender recall',
    productName: 'Acme Blender',
    category: 'consumer-product',
    severity: 'medium',
    recalledAt: '2024-06-03',
    identifiers: [{ kind: 'gtin', value: '00012345678905', source: 'structured' }],
    lotCodes: [],
    sources: [{ source: 'cpsc', sourceId: 'cpsc-1', sourceUrl: 'https://example.gov/1' }],
    updatedAt: '2024-06-04T00:00:00.000Z',
    ...overrides,
  };
}

export function makeDraft(overrides: Partial<RecallDraft> = {}): RecallDraft {
  return recallDraftSchema.parse({
    source: 'cpsc',
    sourceId: 'cpsc-1',
    title: 'Acme blender recall',
    productName: 'Acme Blender',
    category: 'consumer-product',
    severity: 'medium',
    recalledAt: '2024-06-03',
    ...overrides,
  });
}

export function makeAdapter(id: SourceId, fetchDrafts: SourceAdapter['fetchDrafts']): SourceAdapter {
  return { id, label: id, endpoints: [], fetchDrafts };
}

export function ingestResult(
  source: SourceId,
  drafts: RecallDraft[],
  errors: string[] = [],
): IngestResult {
  return {
    source,
    // A stand-in upstream payload: the draft wrapped in a source-only envelope.
    records: drafts.map((draft) => ({ raw: { upstream: draft }, draft })),
    errors,
    fetchedAt: '2026-12-14T00:00:00.000Z',
  };
}

/** FetchContext whose network is disabled: pipeline tests never touch HTTP. */
export function fakeContext(now = new Date('2026-12-14T00:00:00.000Z')): FetchContext {
  return {
    fetch: (() => Promise.reject(new Error('network disabled in tests'))) as typeof fetch,
    now,
    userAgent: 'RecallRadar/0.1.0 (+https://github.com/recallradar/recallradar)',
  };
}

export interface FakeDeps extends AppDeps {
  readonly calls: ListRecallsOptions[];
}

/**
 * In-memory AppDeps that mirrors the repository semantics: same sort order,
 * opaque cursor and filters.
 */
export function createFakeDeps(recalls: Recall[], health: SourceHealth[] = []): FakeDeps {
  const calls: ListRecallsOptions[] = [];

  return {
    calls,
    async listRecalls(options: ListRecallsOptions): Promise<ListRecallsResult> {
      calls.push(options);
      const limit = options.limit ?? 20;
      let rows = [...recalls].sort(
        (a, b) => b.recalledAt.localeCompare(a.recalledAt) || b.id.localeCompare(a.id),
      );

      if (options.source !== undefined) {
        rows = rows.filter((recall) =>
          recall.sources.some((source) => source.source === options.source),
        );
      }
      if (options.category !== undefined) {
        rows = rows.filter((recall) => recall.category === options.category);
      }
      if (options.severity !== undefined) {
        rows = rows.filter((recall) => recall.severity === options.severity);
      }
      if (options.q !== undefined && options.q !== '') {
        const needle = options.q.toLowerCase();
        rows = rows.filter((recall) =>
          [recall.title, recall.productName, recall.brand ?? '', recall.model ?? ''].some((field) =>
            field.toLowerCase().includes(needle),
          ),
        );
      }
      if (options.cursor !== undefined) {
        const cursor = decodeCursor(options.cursor);
        rows = rows.filter(
          (recall) =>
            recall.recalledAt < cursor.recalledAt ||
            (recall.recalledAt === cursor.recalledAt && recall.id < cursor.id),
        );
      }

      const page = rows.slice(0, limit);
      const last = page[page.length - 1];
      return {
        data: page,
        nextCursor:
          rows.length > limit && last !== undefined
            ? encodeCursor({ recalledAt: last.recalledAt, id: last.id })
            : null,
      };
    },
    async getRecall(id: string): Promise<Recall | null> {
      return recalls.find((recall) => recall.id === id) ?? null;
    },
    async listAllRecalls(): Promise<Recall[]> {
      return recalls;
    },
    async getSourceHealth(): Promise<SourceHealth[]> {
      return health;
    },
  };
}

interface StoredRecord {
  hash: string;
  dedupeKey: string;
  raw: unknown;
  normalized: RecallDraft;
}

export interface RecordedRun {
  id: string;
  source: string;
  startedAt: string;
  status: 'running' | 'ok' | 'error';
  finishedAt?: string;
  counts?: Record<string, number>;
  error?: string;
}

/** In-memory PipelineStore: content-hash idempotence, like the D1 repository. */
export class FakePipelineStore implements PipelineStore {
  readonly records = new Map<string, StoredRecord>();
  readonly runs: RecordedRun[] = [];
  readonly recomputeCalls: string[][] = [];
  writes = 0;

  async startRun(input: { source: string; startedAt: string }): Promise<string> {
    const id = `run-${this.runs.length + 1}`;
    this.runs.push({ id, source: input.source, startedAt: input.startedAt, status: 'running' });
    return id;
  }

  async finishRun(input: {
    id: string;
    status: 'ok' | 'error';
    finishedAt: string;
    counts?: Record<string, number>;
    error?: string;
  }): Promise<void> {
    const run = this.runs.find((candidate) => candidate.id === input.id);
    if (run === undefined) return;
    run.status = input.status;
    run.finishedAt = input.finishedAt;
    if (input.counts !== undefined) run.counts = input.counts;
    if (input.error !== undefined) run.error = input.error;
  }

  async upsertSourceRecord(input: SourceRecordUpsert): Promise<SourceRecordWriteResult> {
    const key = `${input.source}\u0000${input.sourceId}`;
    // Mirror the D1 repository: the content hash covers the raw payload.
    const hash = JSON.stringify(input.raw);
    const current = this.records.get(key);
    if (current?.hash === hash) {
      return { status: 'unchanged', affectedDedupeKeys: [] };
    }
    this.records.set(key, {
      hash,
      dedupeKey: input.dedupeKey,
      raw: input.raw,
      normalized: input.normalized,
    });
    this.writes += 1;
    return {
      status: current === undefined ? 'inserted' : 'updated',
      affectedDedupeKeys:
        current === undefined
          ? [input.dedupeKey]
          : [...new Set([current.dedupeKey, input.dedupeKey])],
    };
  }

  async recomputeCanonical(dedupeKeys: readonly string[]): Promise<number> {
    this.recomputeCalls.push([...dedupeKeys]);
    return new Set(dedupeKeys).size;
  }
}
