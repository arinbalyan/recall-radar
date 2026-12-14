import {
  normalizeBrand,
  normalizeGtin,
  normalizeModel,
  normalizeNdc,
  normalizeVin,
  tokenize,
} from './normalize';
import { severityRank } from './types';
import type {
  Identifier,
  IdentifierKind,
  InventoryItem,
  Match,
  MatchTier,
  ProductCategory,
  Recall,
} from './types';

/**
 * Deterministic, explainable tiered matching.
 *
 * The engine is pure and total: it performs no I/O and every input produces an
 * answer. Tiers follow `openspec/.../specs/matching/spec.md`:
 * - Tier 0: exact normalized VIN, NDC or GTIN.
 * - Tier 1: exact normalized brand + model, category compatible.
 * - Tier 2: brand + at least one model token, category compatible, date compatible.
 * - Tier 3: weak description similarity, only on explicit search.
 *
 * `shouldAlert` is true only for tiers 0 and 1. Tier 2 is displayed as
 * "possible match, confirm" by the UI; the kernel only exposes tier/autoAlert.
 */

/** Index keys are joined with a NUL so no normalized component can collide. */
const KEY_SEPARATOR = '\u0000';

/** Minimum Jaccard token similarity for a weak (Tier 3) description match. */
export const MIN_WEAK_SIMILARITY = 0.2;

const CONFIDENCE_BY_TIER: Record<MatchTier, number> = {
  0: 1,
  1: 0.9,
  2: 0.6,
  3: 0.3,
};

const EXACT_KIND_ORDER: readonly IdentifierKind[] = ['vin', 'ndc', 'gtin'];

const KIND_LABELS: Record<IdentifierKind, string> = {
  gtin: 'GTIN',
  ndc: 'NDC',
  vin: 'VIN',
  model: 'model',
  serial: 'serial',
  lot: 'lot',
};

/** Prebuilt lookup maps so matching only visits plausible candidates. */
export interface MatchIndex {
  readonly byGtin: ReadonlyMap<string, readonly Recall[]>;
  readonly byNdc: ReadonlyMap<string, readonly Recall[]>;
  readonly byVin: ReadonlyMap<string, readonly Recall[]>;
  readonly byBrandModel: ReadonlyMap<string, readonly Recall[]>;
  readonly byBrand: ReadonlyMap<string, readonly Recall[]>;
  /**
   * Brand-scoped token index. Key is `brand NUL token`, built from the recall's
   * model (falling back to its product name), so a token only matches inside
   * the same brand.
   */
  readonly byBrandToken: ReadonlyMap<string, readonly Recall[]>;
  readonly byId: ReadonlyMap<string, Recall>;
}

export interface MatchOptions {
  /** Include Tier 3 weak matches. Only explicit user search should set this. */
  includeWeak?: boolean;
  /** Accepted for reproducible callers; matching depends only on stored dates. */
  now?: string;
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function brandModelKey(brand: string, model: string): string {
  return `${brand}${KEY_SEPARATOR}${model}`;
}

function addToIndex(index: Map<string, Recall[]>, key: string, recall: Recall): void {
  if (key === '') return;
  const bucket = index.get(key);
  if (!bucket) {
    index.set(key, [recall]);
    return;
  }
  if (!bucket.some((candidate) => candidate.id === recall.id)) bucket.push(recall);
}

/** Normalize an identifier for exact comparison; non-identity kinds yield null. */
function normalizeIdentifierValue(identifier: Identifier): string | null {
  switch (identifier.kind) {
    case 'gtin':
      return normalizeGtin(identifier.value);
    case 'ndc':
      return normalizeNdc(identifier.value);
    case 'vin':
      return normalizeVin(identifier.value);
    default:
      return null;
  }
}

/** Build the candidate index for a recall set. */
export function buildMatchIndex(recalls: Recall[]): MatchIndex {
  const byGtin = new Map<string, Recall[]>();
  const byNdc = new Map<string, Recall[]>();
  const byVin = new Map<string, Recall[]>();
  const byBrandModel = new Map<string, Recall[]>();
  const byBrand = new Map<string, Recall[]>();
  const byBrandToken = new Map<string, Recall[]>();
  const byId = new Map<string, Recall>();

  for (const recall of recalls) {
    if (!byId.has(recall.id)) byId.set(recall.id, recall);

    const brand = normalizeBrand(recall.brand);
    const model = normalizeModel(recall.model);
    if (brand !== '' && model !== '') {
      addToIndex(byBrandModel, brandModelKey(brand, model), recall);
    }
    if (brand !== '') {
      addToIndex(byBrand, brand, recall);
      const tokenSource = model !== '' ? model : recall.productName;
      for (const token of tokenize(tokenSource)) {
        addToIndex(byBrandToken, brandModelKey(brand, token), recall);
      }
    }

    for (const identifier of recall.identifiers) {
      const value = normalizeIdentifierValue(identifier);
      if (value === null) continue;
      if (identifier.kind === 'gtin') addToIndex(byGtin, value, recall);
      else if (identifier.kind === 'ndc') addToIndex(byNdc, value, recall);
      else if (identifier.kind === 'vin') addToIndex(byVin, value, recall);
    }
  }

  return { byGtin, byNdc, byVin, byBrandModel, byBrand, byBrandToken, byId };
}

/** Candidate recalls that share an identifier, brand+model, brand or token. */
function collectCandidates(item: InventoryItem, index: MatchIndex): Recall[] {
  const seen = new Set<string>();
  const candidates: Recall[] = [];

  const push = (recalls: readonly Recall[] | undefined): void => {
    if (!recalls) return;
    for (const recall of recalls) {
      if (seen.has(recall.id)) continue;
      seen.add(recall.id);
      candidates.push(recall);
    }
  };

  const brand = normalizeBrand(item.brand);
  const model = normalizeModel(item.model);

  for (const identifier of item.identifiers) {
    const value = normalizeIdentifierValue(identifier);
    if (value === null) continue;
    if (identifier.kind === 'gtin') push(index.byGtin.get(value));
    else if (identifier.kind === 'ndc') push(index.byNdc.get(value));
    else if (identifier.kind === 'vin') push(index.byVin.get(value));
  }

  if (brand !== '') {
    if (model !== '') push(index.byBrandModel.get(brandModelKey(brand, model)));
    push(index.byBrand.get(brand));
    for (const token of tokenize(model)) {
      push(index.byBrandToken.get(brandModelKey(brand, token)));
    }
  }

  return candidates;
}

type CategoryComparison = 'agree' | 'conflict' | 'unknown';

/**
 * Category compatibility. `other` is treated as unclassified, like a missing
 * category, because source categories are coarse and often wrong.
 */
function compareCategory(
  itemCategory: ProductCategory | undefined,
  recallCategory: ProductCategory,
): CategoryComparison {
  if (itemCategory === undefined || itemCategory === 'other' || recallCategory === 'other') {
    return 'unknown';
  }
  return itemCategory === recallCategory ? 'agree' : 'conflict';
}

/** Identifier kinds present on both sides after normalization, strongest first. */
function exactIdentifierMatches(item: InventoryItem, recall: Recall): IdentifierKind[] {
  const recallValues = new Map<IdentifierKind, Set<string>>();
  for (const identifier of recall.identifiers) {
    const value = normalizeIdentifierValue(identifier);
    if (value === null) continue;
    const values = recallValues.get(identifier.kind) ?? new Set<string>();
    values.add(value);
    recallValues.set(identifier.kind, values);
  }

  const matched = new Set<IdentifierKind>();
  for (const identifier of item.identifiers) {
    const value = normalizeIdentifierValue(identifier);
    if (value === null) continue;
    if (recallValues.get(identifier.kind)?.has(value)) matched.add(identifier.kind);
  }

  return EXACT_KIND_ORDER.filter((kind) => matched.has(kind));
}

function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) if (b.has(token)) intersection += 1;
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/** Token similarity over the identity-bearing text of an item and a recall. */
function descriptionSimilarity(item: InventoryItem, recall: Recall): number {
  const itemText = [item.label, item.brand ?? '', item.model ?? '', item.notes ?? ''].join(' ');
  const recallText = [recall.title, recall.brand ?? '', recall.productName, recall.model ?? ''].join(
    ' ',
  );
  return jaccard(new Set(tokenize(itemText)), new Set(tokenize(recallText)));
}

function clamp01(value: number): number {
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

/** `autoAlert` is defined as `shouldAlert`, never independently. */
function alertsForTier(tier: MatchTier): boolean {
  return tier === 0 || tier === 1;
}

/** True if and only if the tier is 0 or 1. */
export function shouldAlert(match: Match): boolean {
  return alertsForTier(match.tier);
}

function evaluateRecall(
  item: InventoryItem,
  recall: Recall,
  includeWeak: boolean,
): Match | null {
  const itemBrand = normalizeBrand(item.brand);
  const recallBrand = normalizeBrand(recall.brand);
  const brandMatches = itemBrand !== '' && itemBrand === recallBrand;

  const itemModel = normalizeModel(item.model);
  const recallModel = normalizeModel(recall.model);
  const modelMatches = itemModel !== '' && itemModel === recallModel;

  const recallModelTokens = new Set(tokenize(recall.model ?? ''));
  const overlappingTokens = tokenize(item.model ?? '').filter((token) =>
    recallModelTokens.has(token),
  );

  const category = compareCategory(item.category, recall.category);
  const purchaseDate = item.purchaseDate;
  const hasPurchaseDate = purchaseDate !== undefined && purchaseDate !== '';
  const dateCompatible =
    purchaseDate === undefined || purchaseDate === '' || purchaseDate <= recall.recalledAt;

  const reasons: string[] = [];
  let tier: MatchTier | null = null;
  let similarity: number | undefined;

  const exact = exactIdentifierMatches(item, recall);
  if (exact.length > 0) {
    // An exact VIN/NDC/GTIN identifies the product itself. Category metadata is
    // coarse and frequently missing, so it is reported but does not demote an
    // exact identifier match (see docs/matching.md).
    for (const kind of exact) reasons.push(`exact ${KIND_LABELS[kind]} match`);
    if (category === 'agree') reasons.push('category agrees');
    if (category === 'conflict') {
      reasons.push(`category conflicts: ${item.category ?? 'unknown'} vs ${recall.category}`);
    }
    tier = 0;
  } else if (brandMatches && modelMatches) {
    reasons.push('brand matches', 'model matches');
    if (category === 'agree') reasons.push('category agrees');
    if (category === 'conflict') {
      reasons.push(`category conflicts: ${item.category ?? 'unknown'} vs ${recall.category}`);
      reasons.push('demoted: category conflict');
      tier = 3;
    } else {
      tier = 1;
    }
  } else if (brandMatches && overlappingTokens.length > 0) {
    reasons.push('brand matches', `model token overlap: ${overlappingTokens.join(', ')}`);
    if (category === 'agree') reasons.push('category agrees');
    if (category === 'conflict') {
      reasons.push(`category conflicts: ${item.category ?? 'unknown'} vs ${recall.category}`);
      reasons.push('demoted: category conflict');
      tier = 3;
    } else {
      tier = 2;
    }
  }

  if (tier !== null && hasPurchaseDate && purchaseDate !== undefined) {
    if (dateCompatible) {
      reasons.push('recall date after purchase');
    } else {
      reasons.push(`purchased after recall announcement (${purchaseDate} > ${recall.recalledAt})`);
      // Purchase date is a Tier-2 criterion only. Exact identifiers and exact
      // brand+model matches are not weakened by it: old stock bought after the
      // announcement can still be affected (see docs/matching.md).
      if (tier === 2) {
        reasons.push('demoted: purchase date');
        tier = 3;
      }
    }
  }

  if (tier === null && includeWeak) {
    similarity = descriptionSimilarity(item, recall);
    if (similarity >= MIN_WEAK_SIMILARITY) {
      reasons.push(`description similarity ${similarity.toFixed(2)}`);
      tier = 3;
    }
  }

  // Tier 3 is search-only: a match demoted here is discarded from the
  // automatic list unless the caller explicitly asked for weak matches.
  if (tier === null || (tier === 3 && !includeWeak)) return null;

  const confidence =
    similarity !== undefined && tier === 3
      ? clamp01(similarity)
      : clamp01(CONFIDENCE_BY_TIER[tier]);

  return {
    recallId: recall.id,
    itemId: item.id,
    tier,
    confidence,
    reasons,
    autoAlert: alertsForTier(tier),
  };
}

/**
 * Match one item against an index.
 *
 * Results are sorted by tier ascending, severity descending, recall announcement
 * date descending, then recall id ascending, then item id. Automatic matching
 * never returns Tier 3.
 */
export function matchItem(
  item: InventoryItem,
  index: MatchIndex,
  options: MatchOptions = {},
): Match[] {
  const includeWeak = options.includeWeak ?? false;
  const recalls = includeWeak
    ? [...index.byId.values()]
    : collectCandidates(item, index);

  const seen = new Set<string>();
  const matches: Match[] = [];
  for (const recall of recalls) {
    if (seen.has(recall.id)) continue;
    seen.add(recall.id);
    const match = evaluateRecall(item, recall, includeWeak);
    if (match) matches.push(match);
  }
  return matches.sort(compareMatches(index));
}

/** Convenience: build the index from recalls and match every item. */
export function matchInventory(
  items: InventoryItem[],
  recalls: Recall[],
  options: MatchOptions = {},
): Match[] {
  const index = buildMatchIndex(recalls);
  const matches: Match[] = [];
  for (const item of items) matches.push(...matchItem(item, index, options));
  return matches.sort(compareMatches(index));
}

function compareMatches(index: MatchIndex): (a: Match, b: Match) => number {
  return (a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;

    const recallA = index.byId.get(a.recallId);
    const recallB = index.byId.get(b.recallId);

    const severityA = recallA ? severityRank(recallA.severity) : 0;
    const severityB = recallB ? severityRank(recallB.severity) : 0;
    if (severityA !== severityB) return severityB - severityA;

    const dateA = recallA?.recalledAt ?? '';
    const dateB = recallB?.recalledAt ?? '';
    if (dateA !== dateB) return compareStrings(dateB, dateA);

    const byRecall = compareStrings(a.recallId, b.recallId);
    if (byRecall !== 0) return byRecall;
    return compareStrings(a.itemId, b.itemId);
  };
}
