import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  buildMatchIndex,
  inventoryItemSchema,
  matchInventory,
  matchItem,
  recallSchema,
  shouldAlert,
} from '../src';
import type { Match } from '../src';
import inventoryJson from '../../../examples/inventory.json';
import recallsJson from '../../../examples/recalls.json';
import expectedJson from '../../../examples/expected-matches.json';

/**
 * Golden matching test over the public demo set in `examples/`.
 *
 * The three JSON files are validated with the core schemas, the index is built
 * once, and both the automatic run and the explicit weak search are compared
 * with `examples/expected-matches.json`. That file is the source of truth: a
 * behavior change that alters a tier, an alert or a reason must update it (and
 * `docs/matching.md`) in the same change, never silently.
 */

const expectedMatchSchema = z.object({
  recallId: z.string().min(1),
  tier: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  shouldAlert: z.boolean(),
  reasonIncludes: z.array(z.string().min(1)).min(1),
});

const expectedMatchesSchema = z.object({
  description: z.string().optional(),
  matches: z.record(z.string().min(1), z.array(expectedMatchSchema)),
  searchOnly: z.record(z.string().min(1), z.array(expectedMatchSchema)),
});

type ExpectedMatch = z.infer<typeof expectedMatchSchema>;

const items = z.array(inventoryItemSchema).parse(inventoryJson);
const recalls = z.array(recallSchema).parse(recallsJson);
const expected = expectedMatchesSchema.parse(expectedJson);

const automatic = matchInventory(items, recalls);
const weak = matchInventory(items, recalls, { includeWeak: true });

function forItem(matches: Match[], itemId: string): Match[] {
  return matches.filter((match) => match.itemId === itemId);
}

function matchKey(match: { itemId: string; recallId: string }): string {
  return `${match.itemId}\u0000${match.recallId}`;
}

function expectedKeys(section: Record<string, ExpectedMatch[]>): string[] {
  return Object.entries(section)
    .flatMap(([itemId, entries]) => entries.map((entry) => `${itemId}\u0000${entry.recallId}`))
    .sort();
}

function expectMatch(match: Match | undefined, entry: ExpectedMatch, context: string): void {
  expect(match, `${context}: ${entry.recallId} missing`).toBeDefined();
  if (!match) return;
  expect(match.tier, `${context}: ${entry.recallId} tier`).toBe(entry.tier);
  expect(match.autoAlert, `${context}: ${entry.recallId} autoAlert`).toBe(entry.shouldAlert);
  expect(shouldAlert(match), `${context}: ${entry.recallId} shouldAlert`).toBe(entry.shouldAlert);
  for (const reason of entry.reasonIncludes) {
    expect(
      match.reasons.some((actual) => actual.includes(reason)),
      `${context}: ${entry.recallId} reason "${reason}" in [${match.reasons.join(', ')}]`,
    ).toBe(true);
  }
}

describe('golden examples', () => {
  it('validates the example files against the core schemas', () => {
    expect(items).toHaveLength(8);
    expect(recalls.length).toBeGreaterThanOrEqual(8);
    expect(recalls.length).toBeLessThanOrEqual(10);

    // Every item has an automatic expectation; searchOnly only names real items.
    expect(Object.keys(expected.matches).sort()).toEqual(items.map((item) => item.id).sort());
    const itemIds = new Set(items.map((item) => item.id));
    for (const itemId of Object.keys(expected.searchOnly)) {
      expect(itemIds.has(itemId), itemId).toBe(true);
    }

    // Every expected recall id exists in the recall set.
    const recallIds = new Set(recalls.map((recall) => recall.id));
    for (const key of [...expectedKeys(expected.matches), ...expectedKeys(expected.searchOnly)]) {
      const recallId = key.slice(key.indexOf('\u0000') + 1);
      expect(recallIds.has(recallId), recallId).toBe(true);
    }
  });

  it('matches every item with the expected automatic tiers', () => {
    for (const item of items) {
      const entries = expected.matches[item.id] ?? [];
      const actual = forItem(automatic, item.id);

      expect(
        actual.map((match) => match.recallId).sort(),
        `${item.id}: automatic recall ids`,
      ).toEqual(entries.map((entry) => entry.recallId).sort());

      for (const entry of entries) {
        expectMatch(
          actual.find((match) => match.recallId === entry.recallId),
          entry,
          item.id,
        );
      }

      // Automatic matching never returns a weak match.
      expect(
        actual.every((match) => match.tier < 3),
        `${item.id}: no weak`,
      ).toBe(true);
    }
  });

  it('agrees with per-item matching through a shared index', () => {
    const index = buildMatchIndex(recalls);
    for (const item of items) {
      expect(matchItem(item, index), item.id).toEqual(forItem(automatic, item.id));
    }
  });

  it('returns the searchOnly matches only when weak matching is enabled', () => {
    for (const [itemId, entries] of Object.entries(expected.searchOnly)) {
      const automaticForItem = forItem(automatic, itemId);
      const weakForItem = forItem(weak, itemId);
      for (const entry of entries) {
        expect(
          automaticForItem.some((match) => match.recallId === entry.recallId),
          `${itemId}: ${entry.recallId} must not be automatic`,
        ).toBe(false);
        expectMatch(
          weakForItem.find((match) => match.recallId === entry.recallId),
          entry,
          `${itemId} (weak)`,
        );
      }
    }
  });

  it('adds exactly the searchOnly matches to the weak run', () => {
    const automaticKeys = new Set(automatic.map(matchKey));
    const weakByKey = new Map(weak.map((match) => [matchKey(match), match]));

    // Everything that matched automatically still matches, at the same tier.
    for (const match of automatic) {
      const weakMatch = weakByKey.get(matchKey(match));
      expect(weakMatch, matchKey(match)).toBeDefined();
      expect(weakMatch?.tier, matchKey(match)).toBe(match.tier);
    }

    const weakOnly = weak.filter((match) => !automaticKeys.has(matchKey(match)));
    expect(weakOnly.map(matchKey).sort()).toEqual(expectedKeys(expected.searchOnly));
  });

  it('exercises every tier and never auto-alerts below tier 1', () => {
    const all = [...automatic, ...weak];
    expect(new Set(all.map((match) => match.tier))).toEqual(new Set([0, 1, 2, 3]));

    for (const match of all) {
      expect(match.reasons.length, matchKey(match)).toBeGreaterThan(0);
      expect(match.confidence, matchKey(match)).toBeGreaterThanOrEqual(0);
      expect(match.confidence, matchKey(match)).toBeLessThanOrEqual(1);
      expect(match.autoAlert, matchKey(match)).toBe(shouldAlert(match));
      if (match.tier >= 2) {
        expect(match.autoAlert, `${matchKey(match)} tier ${match.tier}`).toBe(false);
        expect(shouldAlert(match), `${matchKey(match)} tier ${match.tier}`).toBe(false);
      }
    }
  });
});
