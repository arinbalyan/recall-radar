import { z } from 'zod';

/**
 * Domain types and Zod schemas for the RecallRadar kernel.
 *
 * Object schemas are intentionally permissive: source notices routinely omit
 * fields or send empty strings, and a single odd record must never make the
 * whole ingest run fail. Validation that matters for matching (identifier
 * normalization, VIN length, GTIN length) lives in `normalize.ts`.
 */

/** Official recall sources supported by the MVP, in canonical display order. */
export const SOURCE_IDS = ['cpsc', 'openfda', 'nhtsa', 'health-canada', 'uk-opss'] as const;
export const sourceIdSchema = z.enum(SOURCE_IDS);
export type SourceId = z.infer<typeof sourceIdSchema>;

/** Product categories shared by recalls and inventory items. */
export const PRODUCT_CATEGORIES = [
  'food',
  'drug',
  'medical-device',
  'vehicle',
  'child-product',
  'consumer-product',
  'cosmetic',
  'other',
] as const;
export const productCategorySchema = z.enum(PRODUCT_CATEGORIES);
export type ProductCategory = z.infer<typeof productCategorySchema>;

/** Severity exactly as published by the source; never guessed. */
export const SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export const severitySchema = z.enum(SEVERITIES);
export type Severity = z.infer<typeof severitySchema>;

const SEVERITY_RANKS: Record<Severity, number> = {
  low: 0,
  medium: 1,
  high: 2,
  critical: 3,
};

/** Numeric rank for sorting; `critical` is the highest. */
export function severityRank(severity: Severity): number {
  return SEVERITY_RANKS[severity];
}

/** Identifier kinds an item or recall can carry. */
export const IDENTIFIER_KINDS = ['gtin', 'ndc', 'vin', 'model', 'serial', 'lot'] as const;
export const identifierKindSchema = z.enum(IDENTIFIER_KINDS);
export type IdentifierKind = z.infer<typeof identifierKindSchema>;

/** How an identifier was obtained: from a structured field or from free text. */
export const identifierSourceSchema = z.enum(['structured', 'extracted']);
export type IdentifierSource = z.infer<typeof identifierSourceSchema>;

export const identifierSchema = z.object({
  kind: identifierKindSchema,
  value: z.string().min(1),
  source: identifierSourceSchema,
});
export type Identifier = z.infer<typeof identifierSchema>;

/** `YYYY-MM-DD` calendar date. */
export const calendarDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');

/** One official notice backing a canonical recall. */
export const recallSourceRefSchema = z.object({
  source: sourceIdSchema,
  sourceId: z.string().min(1),
  sourceUrl: z.string().optional(),
});
export type RecallSourceRef = z.infer<typeof recallSourceRefSchema>;

/** A normalized record from one source, before cross-source dedupe. */
export const recallDraftSchema = z.object({
  source: sourceIdSchema,
  sourceId: z.string().min(1),
  sourceUrl: z.string().optional(),
  title: z.string(),
  brand: z.string().optional(),
  productName: z.string(),
  model: z.string().optional(),
  category: productCategorySchema,
  severity: severitySchema,
  hazard: z.string().optional(),
  remedy: z.string().optional(),
  recalledAt: calendarDateSchema,
  publishedAt: calendarDateSchema.optional(),
  identifiers: z.array(identifierSchema).default([]),
  lotCodes: z.array(z.string()).default([]),
});
export type RecallDraft = z.infer<typeof recallDraftSchema>;

/** The canonical, deduplicated recall exposed to clients. */
export const recallSchema = z.object({
  id: z.string().min(1),
  dedupeKey: z.string().min(1),
  title: z.string(),
  brand: z.string().optional(),
  productName: z.string(),
  model: z.string().optional(),
  category: productCategorySchema,
  severity: severitySchema,
  hazard: z.string().optional(),
  remedy: z.string().optional(),
  recalledAt: calendarDateSchema,
  publishedAt: calendarDateSchema.optional(),
  identifiers: z.array(identifierSchema),
  lotCodes: z.array(z.string()),
  sources: z.array(recallSourceRefSchema),
  updatedAt: z.string().min(1),
});
export type Recall = z.infer<typeof recallSchema>;

/** One thing the user owns. Stored only on the user's device. */
export const inventoryItemSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  brand: z.string().optional(),
  model: z.string().optional(),
  category: productCategorySchema.optional(),
  identifiers: z.array(identifierSchema).default([]),
  purchaseDate: calendarDateSchema.optional(),
  notes: z.string().optional(),
  createdAt: z.string().min(1),
});
export type InventoryItem = z.infer<typeof inventoryItemSchema>;

/**
 * Match tiers, strongest to weakest:
 * 0 exact identifier, 1 exact brand+model, 2 possible, 3 weak search-only.
 */
export const matchTierSchema = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
  z.literal(3),
]);
export type MatchTier = z.infer<typeof matchTierSchema>;

/** The result of matching one inventory item against one recall. */
export const matchSchema = z.object({
  recallId: z.string().min(1),
  itemId: z.string().min(1),
  tier: matchTierSchema,
  confidence: z.number().min(0).max(1),
  reasons: z.array(z.string().min(1)).min(1),
  autoAlert: z.boolean(),
});
export type Match = z.infer<typeof matchSchema>;
