import type { RecallDraft, SourceId } from '@recallradar/core';

/**
 * Everything an adapter may use from the outside world. Tests inject a fake
 * `fetch`; the network is never touched in the offline suite.
 */
export interface FetchContext {
  fetch: typeof fetch;
  now: Date;
  userAgent: string;
  timeoutMs?: number;
  openFdaApiKey?: string;
}

/**
 * One official recall source. `fetchDrafts` performs the pull and normalization
 * in one step; it returns a per-record error list instead of throwing so one
 * broken source can never abort the others.
 */
export interface SourceAdapter {
  readonly id: SourceId;
  readonly label: string;
  readonly endpoints: string[];
  fetchDrafts(ctx: FetchContext): Promise<IngestResult>;
}

/** Outcome of one adapter pull. `errors` never contains payloads or secrets. */
export interface IngestResult {
  source: SourceId;
  drafts: RecallDraft[];
  errors: string[];
  fetchedAt: string;
}
