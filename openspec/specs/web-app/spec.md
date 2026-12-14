# Web App Specification

## Purpose
Delivers the installable, offline-capable user interface where a private inventory is matched against the public recall index and every match is explained and cited.

## Requirements

### Requirement: Installable offline PWA

The web app SHALL be installable, SHALL cache its app shell, and SHALL remain usable offline with the last downloaded recall index.

#### Scenario: Offline reload
- **WHEN** the user goes offline and reloads the installed app
- **THEN** the app opens, lists the local inventory, and matches against the last downloaded index

#### Scenario: Installability
- **WHEN** the app is opened in a supporting browser
- **THEN** it provides a manifest, icons, and a service worker satisfying install criteria

### Requirement: Recall index synchronization

The app SHALL download the versioned index manifest and shards into IndexedDB, SHALL display the index version and generation date, and SHALL update only on user action or a scheduled background check; only recall-index requests may leave the device.

#### Scenario: First sync
- **WHEN** the app starts with no index stored
- **THEN** it downloads the manifest and every shard, stores them, and shows the version

#### Scenario: Up-to-date index
- **WHEN** the stored manifest version equals the server manifest version
- **THEN** no shard is re-downloaded

### Requirement: Inventory management UI

The app SHALL list, add, edit and delete inventory items, with add flows for barcode scan, VIN and manual brand/model/category entry.

#### Scenario: Add from the UI
- **WHEN** a user completes the manual add form
- **THEN** the item appears in the list immediately and persists after reload

### Requirement: Match list with severity, reasons and citations

For each inventory item the app SHALL show its matches ranked by tier, each with the tier label, severity, hazard, remedy, the `reasons[]`, and a working link to the official notice; Tier 2 SHALL read "Possible match, confirm" and MUST NOT use alert styling.

#### Scenario: Exact match display
- **WHEN** an item has a Tier 1 match
- **THEN** the card shows the alert style, severity, hazard, remedy, reasons and an official-notice link

#### Scenario: Possible match display
- **WHEN** an item has a Tier 2 match
- **THEN** the card reads "Possible match, confirm" and has no alert styling

#### Scenario: Every match is cited
- **WHEN** any match is rendered
- **THEN** at least one official notice link is present and points to the source's official URL

### Requirement: No telemetry and no inventory transmission

The app MUST NOT include analytics, telemetry or ad SDKs, and MUST NOT send inventory data to any server other than an explicitly confirmed third-party lookup.

#### Scenario: Network inspector on add
- **WHEN** a user adds an inventory item with the network inspector open
- **THEN** no request body or URL contains inventory identifiers, labels or notes

#### Scenario: No analytics requests
- **WHEN** the app runs through a normal session
- **THEN** no analytics or telemetry request is made

### Requirement: Honest safety language

The app SHALL state that it is not a safety authority, SHALL link to official notices, and MUST NOT claim an item is safe or give legal or medical advice.

#### Scenario: No safety guarantee
- **WHEN** an item has no matches
- **THEN** the UI says no matching recall was found in the current index, not that the item is safe

### Requirement: Accessible and responsive states

The app SHALL provide loading, empty and error states, keyboard-operable controls, accessible names for inputs, and a layout usable on a phone.

#### Scenario: Empty states
- **WHEN** there is no inventory or no index
- **THEN** the app shows an explanatory empty state with the next action

#### Scenario: Index download error
- **WHEN** the index download fails
- **THEN** the app shows an error with a retry action and keeps the previously stored index
