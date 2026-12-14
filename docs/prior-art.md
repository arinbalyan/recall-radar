# Prior art

Research snapshot: 2026-12-14. Sources are official product pages or documentation
unless noted. The question for every row: does it know _what I own_, and does it match
recalls to it?

## Recall portals and official sources

| Product                                                                                                        | Who it serves                | What it does                                                                                                                    | What it does not do                                                           |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| [CPSC SaferProducts.gov](https://www.saferproducts.gov/) and [CPSC recalls](https://www.cpsc.gov/Recalls)      | US consumers                 | Search/browse consumer-product recalls and reports, submit unsafe-product reports, recall email subscriptions, open data export | Knows nothing about your possessions; no matching, no cross-agency data       |
| [openFDA APIs](https://open.fda.gov/apis/)                                                                     | Developers                   | REST access to FDA food, drug and device enforcement reports, with rich `openfda` annotations                                   | No consumer UI, no inventory, no cross-source identity resolution             |
| [NHTSA SaferCar](https://www.nhtsa.gov/campaign/safercar-app) / [NHTSA recalls](https://www.nhtsa.gov/recalls) | US vehicle owners            | VIN or license-plate recall lookup, save vehicles and equipment, push notifications, official remedy info                       | Vehicles/tires/car seats only; account-based app; no other product categories |
| [Health Canada recalls](https://recalls-rappels.canada.ca/en)                                                  | Canadians                    | One database for consumer products, health products, medical devices, food, cannabis; RSS feeds per category                    | Browse/search only; no personal inventory matching                            |
| [UK OPSS alerts](https://www.gov.uk/product-safety-alerts-reports-recalls)                                     | UK consumers                 | Product safety alerts, reports and recalls, Atom feed, GOV.UK search API                                                        | Browse/search only; no matching to owned items                                |
| [EU Safety Gate](https://ec.europa.eu/safety-gate-alerts/)                                                     | EU consumers and authorities | Rapid alert system for dangerous non-food products, weekly reports, Angular SPA                                                 | No documented public API; no personal inventory; no matching                  |
| [Recalls.gov](https://www.recalls.gov/)                                                                        | US consumers                 | Aggregator linking the six federal recall agencies                                                                              | Link directory; no inventory, no unified record model                         |

## Consumer apps that claim recall matching

| Product                                                                              | Who it serves           | What it does                                                                                             | What it does not do                                                                |
| ------------------------------------------------------------------------------------ | ----------------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| [RecallSentry](https://apps.apple.com/us/app/recallsentry/id6757089047)              | US consumers (iOS/iPad) | Aggregates FDA, USDA, CPSC, NHTSA recalls and claims to match them to products you own; in-app purchases | Closed source; account/cloud based; no local-only guarantee; not free to use fully |
| [RecallGuard](https://recallguard.co/)                                               | US households           | Deduplicated recall notices, alerts for items in your home, free for 5 items                             | Proprietary SaaS; inventory on their servers; no open data or self-hosting         |
| [RecallDefense](https://play.google.com/store/apps/details?id=com.recalldefense.app) | US consumers            | Six agency sources, push/SMS alerts, AI label scanning                                                   | Closed; account-based; push/SMS pipeline; no privacy-first local model             |
| [kept](https://getkeptapp.com/)                                                      | Homeowners              | Home inventory by scan/photo/receipt plus recall alerts, "ask your home" Q&A                             | Proprietary; not open source; no documented conservative matching rules            |
| [Center for Recall Safety](https://centerforrecallsafety.com/how-it-works/)          | Consumers               | SmartScan/AI inventory, recall matching, item location tracking                                          | Closed product; no open spec or local-only architecture                            |

## Home inventory and identity tools

| Product                                                               | Who it serves                             | What it does                                         | What it does not do                                     |
| --------------------------------------------------------------------- | ----------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------- |
| [Sortly](https://www.sortly.com/)                                     | Small businesses, collections, homeowners | Photo inventory, barcodes/QR, custom fields, folders | No recall matching; insurance documentation, not safety |
| [Encircle](https://www.encircle.co/)                                  | Insurance professionals                   | Structured loss documentation for claims             | Not a consumer safety tool; no recall matching          |
| [Open Food Facts](https://world.openfoodfacts.org/)                   | Everyone                                  | Open product identity by barcode (food)              | No recalls; food only; no inventory                     |
| [UPCitemdb](https://www.upcitemdb.com/)                               | Developers                                | UPC lookup with a rate-limited free trial            | Paid for volume; no recalls; no inventory               |
| [GS1 GTIN registry](https://www.gs1.org/)                             | Brands/retailers                          | Authoritative GTIN issuance                          | Paid membership; no public consumer lookup; no recalls  |
| [FDA NDC directory](https://www.accessdata.fda.gov/scripts/cder/ndc/) | Everyone                                  | Official national drug codes for drugs               | Identity only; no recall matching                       |

## What we do differently

1. **Match to what you own, not to a search box.** The inventory is the query. Official
   portals are built for browsing; we turn them into a personal check.
2. **Local-first and private.** Inventory lives in IndexedDB, matching runs in the
   browser in `packages/core`. The server only serves public recall data. None of the
   consumer apps above document this guarantee; several explicitly run matching and
   inventory in the cloud.
3. **Conservative, explainable tiers.** Exact identifiers or exact brand+model
   auto-alert; everything weaker is shown as "possible, confirm", with `reasons[]`.
   Recall portals have no matching; recall apps advertise matching without publishing
   their confidence rules.
4. **Cross-source deduplication with an identifier union.** The same product recall can
   arrive as a CPSC record, an FDA enforcement record, and a Health Canada notice. We
   merge them and keep the best severity and every official link.
5. **Cite, never judge.** Every match links to the official notice and shows hazard,
   severity and remedy as published. We never declare an item safe, and we never give
   legal or medical advice.
6. **Open source, free to run.** MIT, Cloudflare free tier, no accounts, no paid data
   providers, no telemetry. Anyone can audit or self-host the matching.
