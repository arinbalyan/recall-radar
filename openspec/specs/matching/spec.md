# Matching Specification

## Purpose
Deterministically decides whether a recall could concern an owned item, using conservative tiers with explanations and strict alert limits.

## Requirements

### Requirement: Identifier and text normalization

The core SHALL normalize GTIN/UPC/EAN values to GTIN-14, NDCs to the 11-digit form, VINs to 17 uppercase characters without I/O/Q validation errors, and brand/model text by case folding, trimming and removing punctuation; normalization MUST be pure and deterministic.

#### Scenario: GTIN forms converge
- **WHEN** UPC-A, EAN-13 and GTIN-14 encodings of the same product are normalized
- **THEN** all three produce the same GTIN-14 string

#### Scenario: VIN normalization
- **WHEN** a lowercase VIN with surrounding whitespace is normalized
- **THEN** it becomes 17 uppercase characters

### Requirement: Tier 0 exact identifier match

A match SHALL be Tier 0 when any normalized identifier (VIN, NDC or GTIN) is equal on both sides, and Tier 0 SHALL auto-alert.

#### Scenario: VIN exact
- **WHEN** an inventory VIN equals a recall VIN
- **THEN** the match is Tier 0 and auto-alerts

#### Scenario: UPC exact
- **WHEN** an inventory GTIN equals a recall GTIN
- **THEN** the match is Tier 0 and auto-alerts

### Requirement: Tier 1 exact brand and model

A match SHALL be Tier 1 when normalized brand and model are exactly equal and categories agree (equal or unknown on one side); Tier 1 SHALL auto-alert.

#### Scenario: Brand and model exact
- **WHEN** brand `Acme` and model `YZ-400` equal a recall's normalized brand and model and categories agree
- **THEN** the match is Tier 1 and auto-alerts

#### Scenario: Category conflict demotes
- **WHEN** brand and model are exact but the item category is `food` and the recall category is `vehicle`
- **THEN** the match is not Tier 1 and does not auto-alert

### Requirement: Tier 2 possible match

A match SHALL be Tier 2 when the brand matches, at least one model token overlaps, categories agree, and the recall announcement date is compatible with the purchase date; Tier 2 MUST be labeled "possible match, confirm" and MUST NOT auto-alert.

#### Scenario: Weak-but-plausible match
- **WHEN** brand matches, one model token overlaps, category agrees and the recall is after the purchase date
- **THEN** the match is Tier 2 with `autoAlert` false

#### Scenario: Purchase after recall
- **WHEN** the item was purchased after the recall's announcement date
- **THEN** the match is demoted below Tier 2 or discarded

### Requirement: Tier 3 weak search-only match

Description-similarity matches SHALL be Tier 3 and MUST be returned only when the user explicitly runs a search, never in the automatic match list.

#### Scenario: Automatic list excludes weak
- **WHEN** automatic matching runs
- **THEN** no Tier 3 match is returned

#### Scenario: Explicit search includes weak
- **WHEN** the user explicitly searches with a description
- **THEN** Tier 3 candidates may be returned, labeled as weak

### Requirement: Auto-alert invariant

`shouldAlert(match)` MUST be true if and only if the tier is 0 or 1; no Tier 2 or Tier 3 match may ever auto-alert.

#### Scenario: Property test
- **WHEN** any generated match with tier 2 or 3 is evaluated
- **THEN** `shouldAlert` returns false

### Requirement: Every match explains itself

Every returned match MUST include a non-empty `reasons[]` naming the evidence (for example "exact model", "brand matches", "recall date after purchase") and a confidence label.

#### Scenario: Reasons present
- **WHEN** any match is produced
- **THEN** `reasons` has at least one entry and each entry is a human-readable string

### Requirement: Deterministic ranking

Matches SHALL be ranked by tier ascending, then severity descending, then announcement date descending, with a deterministic tie-breaker on recall id; identical inputs MUST produce identical ordered output.

#### Scenario: Stable order
- **WHEN** the same item and recall index are matched twice
- **THEN** the ordered match list is identical

### Requirement: Pure and offline

The matching engine MUST perform no I/O, import no network, database or DOM modules, and MUST run entirely in the browser and in tests.

#### Scenario: No I/O imports
- **WHEN** the core package's import graph is inspected
- **THEN** it contains no network, database, filesystem or DOM modules
