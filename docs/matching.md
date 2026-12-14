# Matching

RecallRadar decides whether an official recall notice could concern something you own.
The engine lives in `packages/core` (`src/match.ts`, `src/normalize.ts`, `src/dedupe.ts`)
and is pure: no network, database, DOM or filesystem access. The same inputs always
produce the same ordered output.

Matching is deliberately conservative. A false alert trains people to ignore recalls; a
silent false negative hides a real one. So only strong evidence alerts, everything weaker
is shown as "possible match, confirm", and every result explains itself.

## Tiers

| Tier | Name                 | Evidence                                                                 | Auto-alert? |
| ---- | -------------------- | ------------------------------------------------------------------------ | ----------- |
| 0    | Exact identifier     | Normalized VIN, NDC or GTIN is equal on both sides.                      | Yes         |
| 1    | Strong               | Normalized brand **and** model are equal, category compatible.           | Yes         |
| 2    | Possible             | Brand equal, at least one model token overlaps, category compatible, recall date compatible with purchase date. | No |
| 3    | Weak                 | Description similarity only. Returned **only** on explicit search.       | No          |

`shouldAlert(match)` is true if and only if `tier` is 0 or 1. `match.autoAlert` is always
set from `shouldAlert`, never independently. The UI renders Tier 2 as "possible match,
confirm" and never uses alert styling for it.

## Normalization

All comparisons use canonical values, never raw source text.

- **Text** (`normalizeText`): NFKD, combining marks removed, lowercase, whitespace
  collapsed.
- **Brand** (`normalizeBrand`): normalized text, punctuation removed, one trailing
  company suffix (`inc`, `incorporated`, `llc`, `ltd`, `limited`, `corp`, `corporation`)
  dropped only while another token remains. Ambiguous words such as `co` are kept.
  "Acme, Inc." and "Acme" are the same brand; a brand literally named "Inc" is not
  reduced to nothing.
- **Model** (`normalizeModel`): uppercase, only letters, digits, `-` and `.`, repeated
  separators collapsed, edge separators trimmed. " yz - 400 " becomes `YZ-400`.
- **GTIN** (`normalizeGtin`): spaces/hyphens are formatting; 8, 12, 13 and 14 digits are
  accepted. UPC-A (12) is left-padded twice to GTIN-14, EAN-13 once, GTIN-14 unchanged.
  EAN-8 stays 8 digits: it encodes a different product number and is never padded.
- **NDC** (`normalizeNdc`): hyphenated 4-4-2, 5-3-2 and 5-4-1 forms are zero-padded to
  the 11-digit 5-4-2 form; an 11-digit value passes through. An **unhyphenated**
  10-digit value is returned unchanged, because the missing segment cannot be known.
- **VIN** (`normalizeVin`): whitespace removed, uppercased, exactly 17 characters from
  the legal VIN alphabet (I, O and Q rejected).

## Tier rules in order

The engine evaluates each candidate and keeps the strongest applicable tier.

### Tier 0 - exact identifier

Any GTIN, NDC or VIN equal after normalization is Tier 0. Reasons name each matching
kind (`exact VIN match`, `exact NDC match`, `exact GTIN match`).

Category disagreement does **not** demote a Tier 0 match. An exact VIN/NDC/GTIN
identifies the product itself, while source categories are coarse metadata that is
often missing or wrong (a food item and a vehicle recall sharing a GTIN means a bad
category or a reused code, not a different product). The conflict is still reported in
`reasons[]`. Name-based tiers are demoted instead, as described below.

### Tier 1 - exact brand and model

Normalized brand and model are equal and the categories are compatible (equal, or
unknown on one side). Reasons: `brand matches`, `model matches`, and `category agrees`
when both sides are known and equal.

### Tier 2 - possible

The brand matches, at least one token of the item model overlaps the recall model,
categories are compatible and the recall announcement date is compatible with the
purchase date. Reasons: `brand matches`, `model token overlap: <tokens>`,
`category agrees`, `recall date after purchase`.

Tier 2 is a lead, not a verdict: the model may differ in the non-overlapping tokens, so
the user must confirm against the official notice.

### Tier 3 - weak, search-only

Description similarity (Jaccard over identity-bearing tokens: label/brand/model/notes
for the item; title/brand/product name/model for the recall) at or above `0.2`. It is
returned only when the caller sets `includeWeak` (an explicit user search), and the
reason is `description similarity 0.xx`. Automatic matching never returns Tier 3.

Explicit weak search evaluates every recall in the index rather than only indexed
candidates. That is acceptable because it is user-initiated and is the only path that
can match on description alone.

## Demotions

- **Category conflict** (both categories known, different, and neither is `other`):
  a brand+model or brand+token match is moved to Tier 3 with
  `demoted: category conflict`. It disappears from the automatic list unless weak
  matches were requested.
- **Purchase date after the recall announcement**: a Tier 2 match is moved to Tier 3
  with `demoted: purchase date` (and the dates in the reason). It disappears from the
  automatic list unless weak matches were requested. Tier 0 and Tier 1 are **not**
  demoted by purchase date: an exact identifier or exact brand+model is strong evidence,
  and old stock bought after the announcement can still be affected. The date is still
  reported in `reasons[]`.
- `other` is treated as unclassified, like a missing category, so it never creates a
  conflict on its own. Categories on both sides must be known and different to conflict.

## Confidence

`confidence` is always in `[0, 1]`.

| Tier | Confidence             |
| ---- | ---------------------- |
| 0    | 1.0                    |
| 1    | 0.9                    |
| 2    | 0.6                    |
| 3    | similarity, or 0.3 for a demoted match |

Confidence is a display aid, not a safety judgement; the tier and `reasons[]` carry the
meaning.

## Reasons

Every match has a non-empty `reasons[]` of human-readable strings, for example:

- `exact VIN match`
- `brand matches`
- `model matches`
- `category agrees`
- `model token overlap: yz`
- `recall date after purchase`
- `description similarity 0.42`
- `category conflicts: food vs vehicle`
- `demoted: category conflict`
- `purchased after recall announcement (2024-07-01 > 2024-06-01)`

## Ranking

Matches are sorted deterministically:

1. tier ascending (strongest first),
2. severity descending (`critical` > `high` > `medium` > `low`),
3. recall announcement date descending,
4. recall id ascending,
5. item id ascending (only relevant when matching an inventory).

Ties are broken by string comparison, not locale-sensitive collation.

## Cross-source dedupe

The same recall can arrive from several agencies. `dedupeKey` is the normalized
identity:

```
brand | model | sorted product tokens (top 6) | ISO week of recalledAt
```

Records with the same key are merged into one canonical `Recall`:

- identifier union by kind+value (a `structured` identifier wins over an `extracted`
  duplicate),
- source union by source+sourceId+sourceUrl, sorted by source order,
- maximum severity,
- earliest `recalledAt` and earliest `publishedAt`,
- longest non-empty `hazard` and `remedy` (ties lexicographic),
- lot-code union sorted and capped at 50,
- display fields from a deterministic representative: severity descending, then
  source order, then source id, then title.

Drafts carry no update timestamp, so `updatedAt` is the latest known
announcement/publication date at UTC midnight. The canonical id is
`r_` + 16 hex characters of FNV-1a 64-bit over the key's UTF-8 bytes: stable across
runs and platforms without crypto.

The week window is intentionally coarse. It can merge two genuinely different incidents
of the same product in the same week (accepted for the MVP), and it can fail to merge one
incident announced in different weeks (a false split, which is safer than a false merge).

## Conservative limitations

- **Reused UPCs.** A GTIN can be reused by a retailer or a white-label producer, so Tier 0
  can point at the wrong product. The UI always shows the product name and links the
  official notice; we never claim the item is definitely affected.
- **Lot codes live in free text.** Lot/batch codes are not parsed reliably. A match asks
  the user to check the lot on the official notice; it never asserts the lot is recalled.
- **NDC ambiguity.** An unhyphenated 10-digit NDC has three possible 11-digit expansions.
  We never guess: the value is kept as-is and may fail to match an 11-digit recall NDC.
  Enter the hyphenated or 11-digit form for a reliable match.
- **8-digit GTIN extraction.** Eight-digit digit runs in free text can be dates or part
  numbers. Extraction is a hint (`source: 'extracted'`); structured fields are trusted
  more.
- **Missing identifiers.** Sources that publish no GTIN/VIN/NDC can only reach Tier 1/2
  through brand, model and tokens, or Tier 3 through an explicit search.
- **Category metadata.** Categories are coarse and sometimes wrong. They can only
  demote name-based matches; an exact identifier still wins.
- **No safety judgement.** Every match cites the official notice with hazard, severity
  and remedy as published. RecallRadar never declares an item safe.

## Worked examples

[`examples/`](../examples) holds a self-contained demo set: eight inventory items,
ten official notices, and the expected result of matching them.
[`examples/expected-matches.json`](../examples/expected-matches.json) is the source of
truth for the golden test in `packages/core/test/examples.test.ts`; change it together
with the JSON inputs, never independently.

One item per tier:

- **Tier 0** - `inv-gtin-grinder` carries UPC `012345678905`; the notice publishes the
  GTIN-14 form `00012345678905`, so normalization makes them equal and the match alerts.
- **Tier 1** - `inv-brand-model-category-stroller` is a `Pip & Puff` `Cloud S3` stroller;
  the notice's `Pip & Puff, LLC` / `cloud s3` normalize to the same brand and model and
  the category agrees, so it alerts.
- **Tier 2** - `inv-possible-camera` is a `Solis Optics` `AC-500`; the `AC-550` notice
  shares the `ac` model token, agrees on category and was announced after the purchase
  date, so it is a "possible match, confirm" and never alerts.
- **Tier 3** - `inv-weak-kettle` shares description words with a `Calder Kitchen` kettle
  notice but no brand or model, so it appears only in an explicit search. The stroller's
  `Cloud S3` candy notice (category conflict) and the camera's `AC-560` notice (bought
  after the announcement) are also search-only after demotion.

## Tests

Behavior is pinned by `packages/core/test/normalize.test.ts`,
`packages/core/test/match.test.ts` and `packages/core/test/dedupe.test.ts`: GTIN
convergence, VIN/NDC forms, Tier 0/1/2/3 positives and negatives, category conflict,
purchase-date demotion, weak search gating, the no-Tier-2/3-alert property, reason and
confidence invariants, indexed matching versus a naive scan, stable ordering, and
cross-source merge.
