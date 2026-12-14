# Data sources

Official recall sources used by the MVP, what we capture from each, and how records map to
the shared `RecallDraft`. Captured fixtures and their exact URLs live in
[`fixtures/README.md`](../fixtures/README.md). All capture probes were made on **2026-12-14**
with the User-Agent `RecallRadar/0.1 (+https://github.com/recallradar/recallradar)`.

Adapters never accept inventory data. Ingest inputs are public endpoints and configuration
only.

## Shared fetching policy

`packages/ingest/src/http.ts` applies the same policy to every source:

- Descriptive `User-Agent` on every request.
- `AbortSignal.timeout` with a 15 s default (`FetchContext.timeoutMs` can override it).
- At most two retries (three attempts) with 500 ms, then 1000 ms backoff, only for HTTP
  429/5xx and network failures. Other 4xx responses and timeouts fail immediately.
- Error messages contain the status and URL, never a response body; credential-like query
  parameters (`api_key`, `key`, `token`, ...) are redacted.
- One pull per source per day is the caller's schedule; adapters do not loop or poll.

## Source summary

| Source        | Adapter         | Endpoint(s)                                                                                                                                              | Captured 2026-12-14                                     | Category                                                                                                                            | Severity                                                                      |
| ------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| CPSC          | `cpsc`          | `https://www.saferproducts.gov/RestWebServices/Recall?format=json`                                                                                       | 200, bare JSON array, 10,126 records                    | child-product when the notice mentions a child/toy/infant, else consumer-product                                                    | high on explicit death/serious-injury/fire/drowning language, else medium     |
| openFDA       | `openfda`       | `https://api.fda.gov/{food,drug,device}/enforcement.json?limit=1000`                                                                                     | 200 for all three, 5 records each in the captured page  | food / drug / medical-device per endpoint                                                                                           | Class I -> critical, Class II -> high, Class III -> medium, missing -> medium |
| NHTSA         | `nhtsa`         | `https://api.nhtsa.gov/recalls/recallsByVehicle?make=&model=&modelYear=` and `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/{vin}?format=json` | 200, 5 recalls for Honda Accord 2020; 200, 1 VIN result | vehicle                                                                                                                             | high when the consequence mentions crash/injury risk, else medium             |
| Health Canada | `health-canada` | `https://recalls-rappels.canada.ca/en/feed/consumer-products-alerts-recalls`, `.../health-products-alerts-recalls`                                       | 200, 3 RSS items per feed                               | from `dc:creator`: medical device -> medical-device, drug -> drug, food -> food, cosmetic -> cosmetic, consumer -> consumer-product | high on explicit danger language, else medium                                 |
| UK OPSS       | `uk-opss`       | `https://www.gov.uk/product-safety-alerts-reports-recalls.atom`                                                                                          | 200, 50 Atom entries (5 kept)                           | child-product when the title mentions a child/toy/baby, else consumer-product                                                       | high on explicit danger language, else medium                                 |

Severity is never invented as a precise agency judgment. Where a source publishes no hazard
class, the conservative default is `medium`, raised only when the notice text itself names a
danger (death, serious injury, fire, drowning, choking, ...). The shared enum has no
`unknown` value, so `medium` is the documented fallback.

## CPSC

- **Feed shape:** JSON only with `?format=json`; the response is a bare array with no
  pagination envelope or total. XML is the default format. The full pull is large (~28 MB at
  capture), so it stays one daily request.
- **Fields used:** `RecallID` -> `sourceId`, `Title`, `RecallDate` -> `recalledAt`,
  `LastPublishDate` -> `publishedAt`, `URL` -> `sourceUrl`, `Products` -> `productName`/
  `model`, `Manufacturers`/`Importers` -> `brand`, `Hazards` -> `hazard`, `Remedies` ->
  `remedy`, `ProductUPCs` -> structured GTIN identifiers, `Description` -> free-text
  identifier extraction.
- **Quirk:** nested collections are strings containing a Python-style repr
  (`"[{'Name': 'Acme'}]"`), not JSON. The adapter reads the first named value with a targeted
  regex and never evaluates the string.
- **Skip rule:** no `RecallID`, title or parseable `RecallDate` -> record skipped and counted.
- **Raw payload:** the parsed JSON record object exactly as it appears in the feed array.

## openFDA

- **Feed shape:** one JSON envelope per endpoint (`meta` + `results[]`). The adapter asks for
  `limit=1000` (one page) and does not paginate with `skip` in the MVP.
- **Fields used:** `recall_number` -> `sourceId`, `product_description` -> `title`/
  `productName`, `recalling_firm` -> `brand`, `reason_for_recall` -> `hazard`,
  `classification` -> `severity`, `recall_initiation_date` -> `recalledAt`, `report_date` ->
  `publishedAt`, `code_info` and the `openfda` UPC/NDC/product-NDC/package-NDC/device-model
  arrays -> identifiers/model.
- **Notice URL:** enforcement records carry no per-record URL, so `sourceUrl` is the official
  openFDA record query (`.../enforcement.json?search=recall_number:"..."`). We do not invent
  an FDA web page.
- **API key:** optional `FetchContext.openFdaApiKey`, appended as `api_key`; it only raises
  rate limits. Anonymous access works.
- **Lot codes:** `code_info` is free text. Lot codes are deliberately not parsed; the user is
  shown the notice and asked to check the lot.
- **Raw payload:** the parsed JSON enforcement record object from `results[]`.

## NHTSA

- **Two endpoints:** `recallsByVehicle` (make/model/year) for recall ingestion and the vPIC
  `DecodeVinValues` endpoint for explicit identity lookups.
- **Fields used:** `NHTSACampaignNumber` -> `sourceId`, `Summary`, `Manufacturer` -> `brand`,
  `Make`/`Model`/`ModelYear` -> `productName`/`model`, `Consequence` -> `hazard`,
  `Remedy`, `ReportReceivedDate` -> `recalledAt`, `Component` -> identifier extraction.
- **Dates:** the feed mixes `MM/DD/YYYY` and `DD/MM/YYYY` (`10/12/2020` vs `25/03/2021`). The
  adapter treats the first component as the day only when it is greater than 12, and records
  anything ambiguous as the US order. This ambiguity is a source defect, not a guess we hide.
- **Query configuration:** recalls are only published per vehicle. `createNhtsaAdapter`
  takes `{make, model, modelYear}`; the registry instance uses the documented example
  (Honda Accord 2020). The VIN decode helper returns identity (VIN, make, model, year), not
  recalls.
- **VIN-specific recalls:** verified on 2026-12-14 that there is no usable VIN recall API:
  `recallsByVehicle?vin=...` returns HTTP 400 (make/model/year required) and
  `recallsByVin?vin=...` returns HTTP 403. A user flow must decode the VIN and then query by
  the decoded make/model/year.
- **Raw payload:** the parsed JSON `recallsByVehicle` record object.

## Health Canada

- **Feed shape:** RSS 2.0 with Dublin Core (`dc:creator`). Default feeds are consumer
  products and health products; the feed list is configurable
  (`createHealthCanadaAdapter(feeds)`). The medical-devices feed was reachable at capture
  (200) but is not enabled by default.
- **Fields used:** `title`, `link` -> `sourceUrl`, `description` -> `hazard`,
  `pubDate` -> `recalledAt`, `dc:creator` -> category, `guid` -> `sourceId`.
- **Link rewrite:** the captured feed emits the internal host `http://rsams-drupal-nginx/...`.
  The adapter maps that origin to `https://recalls-rappels.canada.ca` and leaves every other
  host untouched.
- **Skip rule:** missing title, id or `pubDate` -> item skipped and counted.
- **Raw payload:** the parsed RSS `<item>` node as produced by `fast-xml-parser`.

## UK OPSS

- **Feed shape:** Atom. At capture each entry had only `id`, `updated`, `link` and `title`;
  `summary` was empty. The adapter maps `id`'s trailing slug to `sourceId`, `title` to
  `title`/`productName`, `updated` to `recalledAt`, the alternate link to `sourceUrl`, and
  `summary`/`content` to `hazard` when present.
- **Severity limits:** risk assessments live on the linked GOV.UK page, not in the Atom feed,
  so most entries fall back to `medium`.
- **Raw payload:** the parsed Atom `<entry>` node as produced by `fast-xml-parser`.

## Identity lookups (user-initiated, never ingest)

These run one item at a time, only after an explicit user action, and say who receives the
data. They are not part of the daily pull and never see the inventory as a whole.

| Lookup           | Endpoint                                                                    | Notes                                                                                     |
| ---------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| NHTSA VIN decode | `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/{vin}?format=json` | No key. Returns make/model/year identity.                                                 |
| Open Food Facts  | `https://world.openfoodfacts.org/api/v2/product/{barcode}.json`             | No key. Food-focused; returns product name/brand when the barcode is known.               |
| UPCitemdb        | `https://api.upcitemdb.com/prod/trial/lookup?upc={upc}`                     | Free trial tier, rate-limited. Optional; the user can always enter details manually.      |
| GS1              | GS1 Digital Link / member product data                                      | GS1 is the authoritative GTIN issuer, but there is no free bulk API. We do not scrape it. |

## Sources not covered

Probed 2026-12-14. A blocked host is bot protection that may change; none of these are
required by the MVP.

| Source                   | Observation                                                             | Why no adapter                                                                                                                       |
| ------------------------ | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| USDA FSIS                | `https://www.fsis.usda.gov/recalls` -> HTTP 403                         | Blocked to our client; revisit if a public feed is offered.                                                                          |
| Product Safety Australia | `https://www.productsafety.gov.au/recalls` -> HTTP 403                  | Blocked; ACCC also restricts bulk reuse.                                                                                             |
| Recalls.gov              | `https://www.recalls.gov/` -> HTTP 200 HTML                             | Our probe was not 403, but the site offers no documented machine-readable API; it is an aggregator of the sources we already ingest. |
| EU Safety Gate           | `https://ec.europa.eu/safety-gate-alerts/screen/webReport` -> HTML page | No documented public API; the page is a human report screen, not a feed.                                                             |
