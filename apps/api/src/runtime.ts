import {
  getRecall,
  getSourceHealth,
  listRecalls,
  recomputeCanonicalRecalls,
  finishIngestRun,
  startIngestRun,
  upsertSourceRecord,
  type D1Database,
  type ListRecallsOptions,
  type ListRecallsResult,
} from '@recallradar/db';
import type { Recall } from '@recallradar/core';
import type { AppDeps } from './app';
import type { PipelineStore } from './pipeline';

/** Page size used when the index needs the whole canonical corpus. */
const INDEX_PAGE_SIZE = 100;

/** Every canonical recall, paged through the public listing order. */
async function listAllRecalls(d1: D1Database): Promise<Recall[]> {
  const all: Recall[] = [];
  let cursor: string | undefined;
  for (;;) {
    const options: ListRecallsOptions = { limit: INDEX_PAGE_SIZE };
    if (cursor !== undefined) options.cursor = cursor;
    const page: ListRecallsResult = await listRecalls(d1, options);
    all.push(...page.data);
    if (page.nextCursor === null) return all;
    cursor = page.nextCursor;
  }
}

/** Production AppDeps backed by the D1 repositories. */
export function createAppDeps(d1: D1Database): AppDeps {
  return {
    listRecalls: (options) => listRecalls(d1, options),
    getRecall: (id) => getRecall(d1, id),
    listAllRecalls: () => listAllRecalls(d1),
    getSourceHealth: () => getSourceHealth(d1),
  };
}

/** Production PipelineStore backed by the D1 repositories. */
export function createPipelineStore(d1: D1Database): PipelineStore {
  return {
    startRun: (input) => startIngestRun(d1, input),
    finishRun: (input) => finishIngestRun(d1, input),
    upsertSourceRecord: (input) => upsertSourceRecord(d1, input),
    recomputeCanonical: async (keys) => (await recomputeCanonicalRecalls(d1, keys)).length,
  };
}
