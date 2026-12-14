# Recall Ingest Specification

## Purpose
Pulls official recall notices from public government sources, normalizes them into one schema, and persists them idempotently with raw payloads kept for audit.

## Requirements

### Requirement: Five MVP source adapters behind one contract

The system SHALL provide exactly five MVP source adapters — `cpsc`, `openfda`, `nhtsa`, `health-canada`, `uk-opss` — each implementing the same `SourceAdapter` contract (stable id, display name, official portal, fetch, normalize) and registered in one registry.

#### Scenario: Registry exposes the five sources
- **WHEN** the adapter registry is queried
- **THEN** it returns the five MVP source ids with non-empty display names and official portal URLs

#### Scenario: Unknown source is rejected
- **WHEN** an ingest run is requested for a source id that is not registered
- **THEN** the run is rejected with an error naming the unknown source and no data is written

#### Scenario: openFDA covers food, drug and device
- **WHEN** the openFDA adapter fetches
- **THEN** it covers the food, drug and device enforcement endpoints and tags each record with the endpoint it came from

### Requirement: Polite, key-free fetching

Each adapter SHALL perform at most one daily pull, send a descriptive User-Agent (`RecallRadar/<version> (+repo url)`), use request timeouts and bounded exponential backoff, and MUST work with no API key; an openFDA key MAY be configured only to raise rate limits.

#### Scenario: No API key configured
- **WHEN** no API key is present in the environment
- **THEN** every adapter still fetches successfully and the openFDA adapter uses the anonymous rate limit

#### Scenario: Transient HTTP failure
- **WHEN** a source returns a retryable HTTP status
- **THEN** the adapter retries with exponential backoff up to a bounded number of attempts before reporting failure

#### Scenario: Descriptive User-Agent
- **WHEN** an adapter issues any HTTP request
- **THEN** the request carries the RecallRadar User-Agent header

### Requirement: Pure, fault-tolerant normalization

Each adapter's `normalize` SHALL be pure and SHALL map a raw record to a normalized recall draft containing source, source id, title, product name, brand, model, category, identifiers, severity, hazard, remedy, announcement date, sale dates and an official notice URL; a single malformed record MUST be skipped and counted without aborting the run.

#### Scenario: Fixture normalizes
- **WHEN** a captured fixture record is normalized
- **THEN** the draft contains a source id, a title, an official notice URL and a severity value from the shared enum

#### Scenario: Malformed record is skipped
- **WHEN** one raw record lacks the fields required for identity
- **THEN** it is counted as skipped and the remaining records still normalize

#### Scenario: Severity is never invented
- **WHEN** a source provides no hazard classification
- **THEN** the normalized severity is `unknown` rather than a guessed level

### Requirement: Idempotent persistence with raw payload retention

The system SHALL upsert normalized recalls keyed by `(source, sourceId)` and SHALL retain the raw source payload for every record; re-running an ingest over the same data MUST NOT create duplicates.

#### Scenario: Re-run is idempotent
- **WHEN** the same fixture set is ingested twice
- **THEN** the second run inserts zero new recalls and the total row count is unchanged

#### Scenario: Raw payload is retained
- **WHEN** a record has been ingested
- **THEN** its original raw payload is retrievable by `(source, sourceId)` for audit

#### Scenario: Changed record is updated
- **WHEN** a source re-publishes a record with the same source id but a different remedy
- **THEN** the existing row is updated and no second row is created

### Requirement: Cross-source deduplication

The system SHALL merge normalized recalls that describe the same product incident across sources, keeping one canonical recall with the union of identifiers, the highest severity and every official notice link.

#### Scenario: Same recall from two sources
- **WHEN** CPSC and Health Canada publish records with the same normalized brand, model and a close announcement date
- **THEN** one canonical recall is exposed with both official links and the union of identifiers

#### Scenario: Distinct recalls stay separate
- **WHEN** two records share a brand but describe different products and dates
- **THEN** they remain two separate recalls

### Requirement: Isolated failures and per-source health

A failure in one source MUST NOT change another source's data, and the run SHALL record per-source status, timing, counts and error message.

#### Scenario: One source fails
- **WHEN** the NHTSA adapter throws during a run
- **THEN** the other four sources still ingest and the health record marks NHTSA as failed with its error

#### Scenario: Health is queryable
- **WHEN** ingest runs have completed
- **THEN** each source's last run status, timestamp and record counts can be read without exposing secrets

### Requirement: Ingest never touches user inventory

Adapters and ingest runs MUST NOT read, receive or store user inventory data.

#### Scenario: No inventory input
- **WHEN** an ingest run executes
- **THEN** its inputs are only public source endpoints, configuration and previously stored public recall data
