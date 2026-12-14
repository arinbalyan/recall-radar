import { eq, sql } from 'drizzle-orm';
import { createDb, type D1Database } from '../client';
import { ingestRuns } from '../schema';

export type IngestRunStatus = 'running' | 'ok' | 'error';

export type IngestRunCounts = Record<string, number>;

export interface StartIngestRunInput {
  id?: string;
  source: string;
  startedAt: string;
}

export interface FinishIngestRunInput {
  id: string;
  status: Exclude<IngestRunStatus, 'running'>;
  finishedAt: string;
  counts?: IngestRunCounts;
  error?: string;
}

/** Latest run per source, without secrets or stack traces. */
export interface SourceHealth {
  source: string;
  status: IngestRunStatus;
  startedAt: string;
  finishedAt: string | null;
  counts: IngestRunCounts | null;
  error: string | null;
}

/** Open a run row in `running` state and return its id. */
export async function startIngestRun(
  d1: D1Database,
  input: StartIngestRunInput,
): Promise<string> {
  const id = input.id ?? crypto.randomUUID();
  await createDb(d1)
    .insert(ingestRuns)
    .values({
      id,
      source: input.source,
      startedAt: input.startedAt,
      status: 'running',
      finishedAt: null,
      countsJson: null,
      error: null,
    })
    .run();
  return id;
}

/** Close a run with its final status, counters and error message. */
export async function finishIngestRun(
  d1: D1Database,
  input: FinishIngestRunInput,
): Promise<void> {
  await createDb(d1)
    .update(ingestRuns)
    .set({
      status: input.status,
      finishedAt: input.finishedAt,
      countsJson: input.counts === undefined ? null : JSON.stringify(input.counts),
      error: input.error ?? null,
    })
    .where(eq(ingestRuns.id, input.id))
    .run();
}

/** The most recent run for every source that has ever run. */
export async function getSourceHealth(d1: D1Database): Promise<SourceHealth[]> {
  const db = createDb(d1);
  const rows = await db
    .select()
    .from(ingestRuns)
    .where(
      sql`${ingestRuns.id} IN (
        SELECT id FROM (
          SELECT id, ROW_NUMBER() OVER (PARTITION BY source ORDER BY started_at DESC, id DESC) AS rn
          FROM ingest_runs
        ) WHERE rn = 1
      )`,
    )
    .orderBy(ingestRuns.source);

  return rows.map((row) => ({
    source: row.source,
    status: row.status as IngestRunStatus,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    counts: row.countsJson === null ? null : (JSON.parse(row.countsJson) as IngestRunCounts),
    error: row.error,
  }));
}
