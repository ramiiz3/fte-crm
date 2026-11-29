# CRM 5.0 — second development increment

Apply after the CRM 5.0 Foundation DEV patch. Not a production release. The normal 4.0.9 runtime retains legacy behavior; only `CRM5_DEV=1` activates the new integration. The development server binds to loopback and uses a fresh temporary database for each start, ignoring CRM_DATA_DIR and not loading .env. Do not enter real contacts or credentials. Outbound email is disabled. Production mode explicitly refuses this flag.

Run `node --test edition-v5.test.mjs workspace-v5.test.mjs` with the supported Node version. This exercises the actual HTTP API on isolated temporary data. `npm test` exercises the existing legacy regression suite.

## Integrated in this increment
- Actual website capture, manual record saves and CRM import use edition-scoped email matching, so an email can correspond to independent leads in separate editions.
- Linked record creation/edit checks ensure contacts, deals, tasks, registrations, invoices, meetings and commercial documents agree on the event. Existing linked history is not moved implicitly. Registration receipts and payment/invoice creation stay attached to the correct edition.
- In the development runtime the existing `records` table remains the canonical source for leads, with independent marketing contacts stored in the new foundation's v5 email tables. The v5 shadow lead table is unused by this runtime. Every new saved CRM lead with an email is synchronized to the brand email contact and the applicable audience/event associations. Permission is not granted implicitly.
- Manager-only development endpoints: `GET /api/v5/email-contacts`, `POST /api/v5/email-categories` (`name`), `POST /api/v5/email-import` (`rows`, optional `categoryIds`, optional `eventId`). A 10,000-address API import leaves lead/task counts unchanged. Imports validate transactionally; duplicate email addresses are merged within the brand.

## Still required before release
The development UI has not been migrated. Existing campaign/sequence targeting, inbox attribution, consent synchronization, marketing editing/deletion, event filters, brand creation/switching, role membership, migration of existing records, reset/restore and full scoped API reads are not complete. Legacy marketing/sequence actions are disabled in the isolated development build rather than routing them into mixed contact data. Only the default FutureTech Expo brand is active in this development runtime; the brand-capable foundation is not yet a complete multi-brand application. Do not deploy or use real records until a complete cutover is tested.
