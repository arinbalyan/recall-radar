import { drizzle, type DrizzleD1Database } from 'drizzle-orm/d1';
import * as schema from './schema';

/**
 * Structural subset of the Cloudflare D1 binding that packages/db needs.
 *
 * Declaring it locally keeps the package free of `@cloudflare/workers-types`
 * (the package compiles with `types: []`) while staying assignable from a real
 * D1 binding in a Worker and from Miniflare in tests.
 */
export interface D1Result<T = unknown> {
  results: T[];
  success: boolean;
  meta: { changes?: number; duration?: number; last_row_id?: number };
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = unknown>(columnName?: string): Promise<T | null>;
  all<T = unknown>(): Promise<D1Result<T>>;
  run<T = unknown>(): Promise<D1Result<T>>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
  exec(query: string): Promise<{ count: number; duration: number }>;
}

export type Database = DrizzleD1Database<typeof schema>;

/** Drizzle client over a D1 binding. */
export function createDb(d1: D1Database): Database {
  return drizzle(d1 as unknown as Parameters<typeof drizzle>[0], { schema });
}

/** Run prepared statements as one D1 batch; an empty batch is a no-op. */
export async function runStatements<T = unknown>(
  d1: D1Database,
  statements: D1PreparedStatement[],
): Promise<D1Result<T>[]> {
  if (statements.length === 0) return [];
  return d1.batch<T>(statements);
}
