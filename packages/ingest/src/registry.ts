import type { SourceId } from '@recallradar/core';
import { cpscAdapter } from './cpsc';
import { healthCanadaAdapter } from './health-canada';
import { nhtsaAdapter } from './nhtsa';
import { openFdaAdapter } from './openfda';
import { ukOpssAdapter } from './uk-opss';
import type { SourceAdapter } from './types';

/** The five MVP adapters in canonical display order. */
export const SOURCE_ADAPTERS: SourceAdapter[] = [
  cpscAdapter,
  openFdaAdapter,
  nhtsaAdapter,
  healthCanadaAdapter,
  ukOpssAdapter,
];

/** Look up an adapter by source id; unknown ids are rejected by name. */
export function getAdapter(id: SourceId | string): SourceAdapter {
  const adapter = SOURCE_ADAPTERS.find((candidate) => candidate.id === id);
  if (!adapter) throw new Error(`Unknown recall source: ${id}`);
  return adapter;
}
