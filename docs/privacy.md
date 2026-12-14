# Privacy

RecallRadar is built so that the sensitive part, the list of what you own, never leaves
your device. This document describes exactly what is stored, what is sent, and what the
guarantees do not cover. It is written to be checked, not taken on faith.

## Short version

- No accounts, no cookies, no telemetry, no analytics, no ad SDKs, no fingerprinting.
- Inventory data lives only in your browser's IndexedDB. There is no server-side
  inventory and no RecallRadar endpoint that accepts it.
- The only automatic network traffic is downloading the public recall index, and that
  request carries no user data.
- Optional identity lookups (VIN decode, barcode lookup) send one identifier, for one
  item, only after you explicitly confirm, and they name the recipient first.
- Adding, editing or deleting an item performs zero network requests.

## Data inventory

### On your device (IndexedDB)

The web app uses IndexedDB (through Dexie) for everything that belongs to you:

| Stored data     | Contents                                                                                                                                                            | Why                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Inventory items | id, optional label, brand, model, category, serial, purchase date, notes, normalized identifiers (GTIN/UPC, NDC, VIN, model, serial) and created/updated timestamps | Local inventory and matching                |
| Recall index    | Downloaded manifest and shards of public recall data                                                                                                                | Offline matching without contacting the API |
| Index metadata  | Index version, generation date, shard bookkeeping                                                                                                                   | Re-download only when the index changes     |
| Settings        | Local preferences                                                                                                                                                   | App behavior                                |

This data stays in your browser profile on your device. It is not uploaded, synced or
backed up by RecallRadar.

### On the server (Cloudflare D1)

The API stores public recall data only: raw payloads from official government sources,
normalized recall records, and per-source ingest run status. There are no accounts, no
sessions, no cookies and no inventory tables. The API is read-only: every route is `GET`,
and any other method returns `405` without writing anything.

## Network calls

### Recall index (automatic, no user data)

The app downloads the index manifest and shards from the RecallRadar API
(`GET /v1/index/manifest`, `GET /v1/index/shards/:id`). These are ordinary reads of public
data: the request contains no inventory, identifiers, labels, notes or purchase dates. Like
any HTTP request, the server and network see standard metadata such as your IP address,
User-Agent and the URL requested. Responses are public and cacheable, and the API uses no
cookies or credentials.

The daily ingest of official recall sources runs on the server, not on your device, and
never touches inventory data.

### Optional identity lookups (explicit, one item at a time)

Some add flows can offer to look up product identity. These lookups are **never
automatic**, are **not part of ingest**, and require an explicit confirmation that names
the recipient. Exactly what is sent:

| Lookup                 | Recipient                             | What is sent                     | What comes back                  |
| ---------------------- | ------------------------------------- | -------------------------------- | -------------------------------- |
| VIN decode             | NHTSA (vPIC), `vpic.nhtsa.dot.gov`    | The 17-character VIN of one item | Make, model, model year          |
| Barcode product lookup | Open Food Facts (`openfoodfacts.org`) | The barcode (GTIN) of one item   | Product name and brand, if known |
| Barcode product lookup | UPCitemdb (`upcitemdb.com`)           | The barcode (GTIN) of one item   | Product identity, if known       |

Nothing else is included: no label, notes, purchase date, other items or the inventory as
a whole. If you decline the lookup, the identifier is still stored locally and no request
is made; you can always enter the details manually. These third parties receive the
identifier directly and may log it under their own privacy policies, which RecallRadar
does not control.

## Adding an item performs zero network requests

This is an acceptance test, not a slogan. With the browser network inspector open, adding,
editing or deleting an inventory item must issue no request at all; in particular no
request may carry an inventory identifier, label or note. Only an index sync (public
data) or an explicitly confirmed third-party lookup may leave the device. The web-app
spec records this as a requirement, and it is verified with the network inspector and,
once the web inventory is implemented, an automated test that intercepts all requests.

## Logging

- Inventory payloads are never logged. The app does not send them anywhere, so there is
  nothing to log.
- The API has no user data to log. It serves public recall data; access logs at the host
  contain only standard request metadata.
- Ingest logs contain counts and error messages only, never source payloads.

## Hosting: what Cloudflare can and cannot see

RecallRadar deploys on Cloudflare's free tier: Pages serves the static web app, and a
Worker with D1 serves the public recall API and stores public recall data.

Cloudflare, like any hosting provider or network operator, can see request metadata for
traffic that reaches it: IP address, User-Agent, requested URL, timing and similar
connection data. It **cannot** see your inventory, notes or purchase dates, because those
never leave your browser. There is no analytics or tracking script on the app, and no
server-side session or profile to correlate requests with a person. We are not claiming
that IP metadata does not exist; we are claiming that it is not linked to inventory data,
because the server never receives any.

## User controls

- **Export** the inventory as a JSON file you keep.
- **Import** an exported file to restore it.
- **Delete** individual items, or **clear all local data** after confirmation.
- **Clear site data** in your browser at any time; this removes the inventory, the cached
  index and settings for the site.

Because there is no account or server copy, deleting local data is the complete deletion.
RecallRadar cannot restore it for you.

## Threat model and limits

RecallRadar protects against servers, trackers and network observers learning what you
own. It does not protect against someone who already controls your device or browser.

| Scenario                                  | What can happen                                                           | What RecallRadar does / does not do                                                                                             |
| ----------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Someone uses your unlocked device/browser | They can read your inventory in IndexedDB                                 | Not prevented; use your device lock and browser profile protections                                                             |
| Browser extension with broad site access  | It can read or modify page data, including IndexedDB                      | Not prevented; install only trusted extensions                                                                                  |
| Malicious script injected into the page   | It could read local data                                                  | The app ships no third-party analytics or ad scripts, which keeps the attack surface small, but no web app can promise immunity |
| You confirm a third-party lookup          | That service receives the VIN or barcode                                  | Disclosed before the request; optional and one item at a time; the service's own policy applies                                 |
| Network/hosting metadata                  | IP address and request metadata are visible to the host and network       | Unavoidable for any web request; not linked to inventory                                                                        |
| Compromised device, OS or browser         | Malware or a modified browser can read anything the browser can           | Out of scope: no client-side app can defend against a compromised endpoint                                                      |
| Backups and sync                          | Browser profile backups, OS backups or browser sync may include IndexedDB | RecallRadar does not create them; check your own backup and sync settings                                                       |
| Shared or public computer                 | Another user of the same browser profile could see the inventory          | Use a private window or clear site data afterwards                                                                              |

No encryption layer beyond what the browser and operating system provide is added to the
local data. The threat model is "honest server, honest network observer, untrusted
server" rather than "untrusted device".

## What we never do

- No account, sign-in or server-side inventory.
- No sale or sharing of inventory data; there is nothing to sell.
- No telemetry, analytics, ad SDKs, trackers or fingerprinting.
- No email or push notifications in v0.
- No automatic third-party lookups: the VIN or barcode is sent only after you confirm.
- No claim that an item is safe. We link to the official notice and never make a safety
  judgement ourselves.

## Related docs

- [Architecture](architecture.md) - data flow, API routes and trust boundaries.
- [Data sources](data-sources.md) - official feeds, adapters and identity lookups.
- [Matching](matching.md) - how matches are produced and ranked.
- [AGENTS.md](../AGENTS.md) - privacy rules contributors must follow.
