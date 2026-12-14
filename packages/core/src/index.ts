/**
 * @recallradar/core - domain types, normalization, matching and confidence.
 * Pure functions only: no network, database, DOM or filesystem access.
 */
export const CORE_VERSION = '0.1.0';

export * from './types';
export * from './normalize';
export * from './match';
export * from './dedupe';
