import { dedupeKey, type SourceId } from '@recallradar/core';
import type {
  FinishIngestRunInput,
  SourceRecordUpsert,
  SourceRecordWriteResult,
  StartIngestRunInput,
} from '@recallradar/db';
import type { FetchContext, SourceAdapter } from '@recallradar/ingest';

/**
 * Persistence the pipeline needs. Production wires the D1 repositories from
 * `runtime.ts`; tests use an in-memory fake.
 */
export interface PipelineStore {
  startRun(input: StartIngestRunInput): Promise<string>;
  finishRun(input: FinishIngestRunInput): Promise<void>;
  upsertSourceRecord(input: SourceRecordUpsert): Promise<SourceRecordWriteResult>;
  /** Rebuild affected canonical recalls once; returns how many were written. */
  recomputeCanonical(dedupeKeys: readonly string[]): Promise<number>;
}

export interface RunIngestInput {
  adapters: readonly SourceAdapter[];
  ctx: FetchContext;
  store: PipelineStore;
}

export interface SourceRunSummary {
  source: SourceId;
  status: 'ok' | 'error';
  drafts: number;
  errors: number;
  affected: number;
}

export interface IngestSummary {
  sources: SourceRunSummary[];
  canonicalCount: number;
}

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/\s+/g, ' ').slice(0, 500);
}

/**
 * Run every adapter in isolation, persist drafts and rebuild affected canonical
 * recalls once. A thrown adapter or record write marks only that source as
 * failed; the remaining sources always run.
 *
 * Only counts and error messages are logged: never payloads or secrets.
 */
export async function runIngest({ adapters, ctx, store }: RunIngestInput): Promise<IngestSummary> {
  const summaries: SourceRunSummary[] = [];
  const allAffected = new Set<string>();

  for (const adapter of adapters) {
    const startedAt = ctx.now.toISOString();
    const messages: string[] = [];
    const affected = new Set<string>();
    let drafts = 0;
    let status: 'ok' | 'error' = 'ok';
    let runId: string | undefined;

    try {
      runId = await store.startRun({ source: adapter.id, startedAt });
      const result = await adapter.fetchDrafts(ctx);
      messages.push(...result.errors);

      for (const record of result.records) {
        const write = await store.upsertSourceRecord({
          source: record.draft.source,
          sourceId: record.draft.sourceId,
          // Keep both representations: the upstream payload for audit and the
          // normalized draft for matching. The content hash covers `raw`, so a
          // changed payload updates the row even if the draft is identical.
          raw: record.raw,
          normalized: record.draft,
          dedupeKey: dedupeKey(record.draft),
          fetchedAt: result.fetchedAt,
        });
        drafts += 1;
        for (const key of write.affectedDedupeKeys) affected.add(key);
      }

      // A source that returned nothing and reported errors has failed; a
      // partial pull with skipped records stays `ok` and keeps its counters.
      if (messages.length > 0 && drafts === 0) status = 'error';
    } catch (error) {
      status = 'error';
      messages.push(errorMessage(error));
    }

    const counts = { drafts, errors: messages.length, affected: affected.size };
    if (runId !== undefined) {
      await store.finishRun({
        id: runId,
        status,
        finishedAt: ctx.now.toISOString(),
        counts,
        ...(status === 'error' && messages.length > 0
          ? { error: messages.join('; ').slice(0, 1000) }
          : {}),
      });
    }

    for (const key of affected) allAffected.add(key);
    console.info(
      `[ingest] ${adapter.id} ${status} drafts=${drafts} errors=${messages.length} affected=${affected.size}`,
    );
    for (const message of messages) console.warn(`[ingest] ${adapter.id}: ${message}`);

    summaries.push({ source: adapter.id, status, drafts, errors: messages.length, affected: affected.size });
  }

  const canonicalCount =
    allAffected.size === 0 ? 0 : await store.recomputeCanonical([...allAffected]);

  return { sources: summaries, canonicalCount };
}
