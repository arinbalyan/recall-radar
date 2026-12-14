# Recall Api Specification

## Purpose
Serves the public recall index to the web app as a read-only API with pagination and an offline-downloadable index, without accounts or user data.

## Requirements

### Requirement: Read-only public API

The API SHALL expose only read operations and MUST NOT accept, store or return user inventory data; there are no accounts, cookies or server-side user state.

#### Scenario: Non-GET request
- **WHEN** a client sends POST, PUT, PATCH or DELETE to an API route
- **THEN** the API responds 405 and writes nothing

#### Scenario: No user data fields
- **WHEN** the API request and response schemas are inspected
- **THEN** they contain only public recall data and contain no inventory or account fields

### Requirement: Paginated recall listing

The API SHALL list recalls with a stable opaque cursor, a configurable limit, and optional filters for source, category, severity and announcement date, returning `{ data, nextCursor }` where `nextCursor` is null on the last page.

#### Scenario: First page
- **WHEN** a client requests the recall list with no cursor
- **THEN** the API returns at most the requested limit of recalls plus a cursor when more remain

#### Scenario: Cursor continuation
- **WHEN** a client requests the next page with the returned cursor
- **THEN** the API returns the following records with no duplicates or gaps relative to the first page

#### Scenario: Filter
- **WHEN** a client filters by source `cpsc`
- **THEN** every returned recall has source `cpsc`

#### Scenario: Invalid limit
- **WHEN** a client requests a limit outside the allowed bounds or a malformed cursor
- **THEN** the API responds 400 with a descriptive error

### Requirement: Single recall lookup

The API SHALL return one recall by id with its normalized fields, the union of identifiers, severity, hazard, remedy and every official notice link, or 404 when unknown.

#### Scenario: Known recall
- **WHEN** a client requests an existing recall id
- **THEN** the response includes at least one official notice URL and the recall's severity

#### Scenario: Unknown recall
- **WHEN** a client requests an id that does not exist
- **THEN** the API responds 404

### Requirement: Compact offline index

The API SHALL serve a versioned index manifest and chunked index shards containing every field the client matcher needs, so the web app can match offline; the manifest SHALL state version, generation date, shard count and total records, and responses SHALL support conditional requests.

#### Scenario: Manifest describes the index
- **WHEN** a client requests the index manifest
- **THEN** it receives a version, generation timestamp, and the list of shards with record counts

#### Scenario: Shards reconstruct the corpus
- **WHEN** a client downloads every shard listed in the manifest
- **THEN** the union contains exactly the manifest's total record count with no duplicate ids

#### Scenario: Conditional request
- **WHEN** a client sends the manifest's ETag in `If-None-Match` and the index has not changed
- **THEN** the API responds 304 with no body

### Requirement: Per-source health endpoint

The API SHALL expose a health endpoint reporting, per source, the last run status and timestamp and the stored record count, without secrets or stack traces.

#### Scenario: Health response
- **WHEN** a client requests health
- **THEN** each of the five sources appears with a status, a timestamp or null, and a record count

#### Scenario: No secrets
- **WHEN** the health response is inspected
- **THEN** it contains no API keys, tokens or raw error stack traces

### Requirement: Public caching and CORS

Responses SHALL be cacheable public data with CORS enabled for read-only cross-origin use and no credentials.

#### Scenario: Cross-origin read
- **WHEN** a browser on a different origin requests the API
- **THEN** the response permits the read without cookies or credentials
