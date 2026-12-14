# Captured fixtures

Captured with `curl` on **2026-12-14** using the User-Agent
`RecallRadar/0.1 (+https://github.com/recallradar/recallradar)`. These are trimmed copies of
public government payloads used by the offline test suite. Nothing here is invented, and no
personal data or secrets are included: every record is a public product-recall notice, and
company addresses/contacts are those the agencies publish.

## Exact source URLs

| Fixture | URL |
| --- | --- |
| `cpsc/recalls.json` | `https://www.saferproducts.gov/RestWebServices/Recall?format=json` |
| `openfda/food-enforcement.json` | `https://api.fda.gov/food/enforcement.json?limit=5` |
| `openfda/drug-enforcement.json` | `https://api.fda.gov/drug/enforcement.json?limit=5` |
| `openfda/device-enforcement.json` | `https://api.fda.gov/device/enforcement.json?limit=5` |
| `nhtsa/vin-decode.json` | `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/1HGCM82633A004352?format=json` |
| `nhtsa/recalls-by-vehicle.json` | `https://api.nhtsa.gov/recalls/recallsByVehicle?make=honda&model=accord&modelYear=2020` |
| `health-canada/consumer-products.xml` | `https://recalls-rappels.canada.ca/en/feed/consumer-products-alerts-recalls` |
| `health-canada/health-products.xml` | `https://recalls-rappels.canada.ca/en/feed/health-products-alerts-recalls` |
| `uk-opss/product-safety-alerts.atom` | `https://www.gov.uk/product-safety-alerts-reports-recalls.atom` |

## Trimming method

- JSON: kept the response envelope (`meta`, `Count`, `Message`, ...) and 5 records per file
  (the VIN decode has the single record the API returned). Every string value is cut to
  2,000 characters; no field was renamed or removed.
- CPSC: the full feed is a bare array of 10,126 records. Kept the first four in feed order plus
  one record whose `ProductUPCs` is non-empty, so the structured-UPC path has real coverage.
- RSS/Atom: kept the original document header and the first 3 RSS items / 5 Atom entries,
  then closed the document. `<description>` text is cut to 2,000 characters. The XML remains
  valid and namespace declarations are unchanged.
- Health Canada item links use the feed's internal host (`rsams-drupal-nginx`); the adapter
  rewrites that origin to `https://recalls-rappels.canada.ca`. The fixture keeps the captured
  link verbatim.

## Known capture limits

- openFDA `openfda` blocks are empty in the captured records, so structured UPC/NDC coverage
  comes from `code_info` free text in tests.
- UK OPSS entries carry only id/title/updated/link; `summary` is empty in the feed.
- NHTSA `recallsByVehicle` has no VIN field; VIN identity comes from the vPIC decode fixture.
