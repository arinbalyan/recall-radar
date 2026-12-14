# Inventory Specification

## Purpose
Lets a user record what they own, entirely on their device, with enough identifiers for conservative recall matching.

## Requirements

### Requirement: Local-only inventory storage

The web app SHALL store inventory items in the browser (IndexedDB) with no account and no server-side copy; each item SHALL have an id, optional label, brand, model, category, serial, purchase date, notes, a list of identifiers, and created/updated timestamps.

#### Scenario: Item survives reload
- **WHEN** a user adds an item and reloads the page
- **THEN** the item is still listed with all entered fields

#### Scenario: Delete
- **WHEN** a user deletes an item
- **THEN** it disappears from the list and from IndexedDB after reload

### Requirement: Multiple normalized identifiers per item

An inventory item SHALL accept multiple identifiers of kind GTIN/UPC, NDC, VIN, model or serial, and the app SHALL normalize them on entry and reject invalid values with a visible message.

#### Scenario: UPC and EAN normalize together
- **WHEN** a user enters UPC `012345678905` and EAN-13 `0012345678905` on different items
- **THEN** both are stored as the same GTIN-14 normalized value

#### Scenario: Invalid VIN rejected
- **WHEN** a user enters a VIN shorter than 17 characters
- **THEN** the app shows a validation message and does not save that identifier

#### Scenario: NDC variants normalize together
- **WHEN** a user enters the same NDC in 10-digit and 11-digit formats
- **THEN** both normalize to the same 11-digit value

### Requirement: Add by barcode scan

The app SHALL support adding an item by scanning a barcode with the browser `BarcodeDetector` API when available and a JavaScript decoding fallback otherwise, storing the scanned GTIN as an identifier.

#### Scenario: BarcodeDetector available
- **WHEN** the browser supports `BarcodeDetector` and a barcode is scanned
- **THEN** the decoded digits are added as a normalized GTIN identifier

#### Scenario: Fallback path
- **WHEN** the browser lacks `BarcodeDetector` and a barcode is scanned
- **THEN** the JavaScript fallback decodes it and the same GTIN identifier is added

#### Scenario: Camera denied
- **WHEN** camera permission is denied
- **THEN** the app explains the error and manual entry remains available

### Requirement: Add by VIN with explicit third-party disclosure

The app SHALL validate a 17-character VIN locally and MAY offer an optional VIN decode through NHTSA only after an explicit user confirmation that names NHTSA as the recipient; decoding MUST never happen automatically.

#### Scenario: VIN stored locally
- **WHEN** a user enters a valid VIN and declines decoding
- **THEN** the VIN is stored as an identifier and no network request is made

#### Scenario: Decode is explicit
- **WHEN** a user confirms the decode action
- **THEN** the app sends only that VIN to NHTSA and fills in returned make/model/year fields

### Requirement: Manual entry

The app SHALL allow adding an item with brand, model and category alone, without any identifier.

#### Scenario: Brand and model only
- **WHEN** a user saves an item with brand and model but no identifiers
- **THEN** the item is stored and can still produce Tier 1 or Tier 2 matches

### Requirement: Adding an item performs no network requests

Creating, editing or deleting an inventory item MUST issue zero network requests; only recall-index requests and explicitly confirmed third-party lookups may leave the device.

#### Scenario: Network inspector
- **WHEN** a user adds an item with the browser network inspector open
- **THEN** no request carries inventory data and no request is made by the save operation

### Requirement: Local export and import

The app SHALL let the user export the inventory as a JSON file and import it back, and SHALL let the user clear all local data after confirmation.

#### Scenario: Round trip
- **WHEN** a user exports the inventory, clears it, and imports the file
- **THEN** the same items and identifiers are restored
