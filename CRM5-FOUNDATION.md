# FTE CRM 5.0 — development foundation (not a production release)

This source-only development increment was prepared against the existing 4.0.9 source and all available updates through Admin Cleanup Fix. It does not change the existing server, web UI, deployment manifest, database, or WordPress plugins. Do not apply/deploy it as a finished 5.0 release. It contains the new data layer and four executable isolated SQLite tests. Run `node --test workspace-v5.test.mjs` using the project's supported Node runtime (22.13 or newer). All 64 existing regression tests also passed in this environment. No live delivery or payment tests were run.

## Model
- Brand and edition identifiers, enforced with composite foreign keys. Event names are not keys: Dubai March and Dubai October can coexist.
- Independent leads per brand and event; the same normalized email can be used in multiple event leads, but not twice in one event. A brand-only unassigned lead is distinct from an event lead.
- Marketing contacts are independent records, deduplicated per brand. Importing an email list does not insert leads, tasks or assignments. Creating a lead synchronizes its email and selected/default category without opting the recipient in.
- Event/category associations use a joint key, preventing a category from one edition being combined accidentally with another edition. Broad brand-level marketing categories are still available independently.
- Consent is brand-specific, evidence is logged, and existing global suppression is conservative across brands. Deleting a lead does not delete the email contact; deleting an email contact does not delete its leads or suppression history.
- Legacy audit checks event associations on leads, contact links, direct business records, meetings, commercial documents, and capture receipts. It reports ambiguous multi-event leads rather than silently moving their linked data. The staging migration preserves original lead IDs and source records, copies categories and legacy consent flags, and leaves unassigned records unassigned. Legacy marketing-source contacts are flagged for later classification, not automatically removed. This migration is not the final cutover.

## Remaining integration before deployment
1. Wire existing APIs and user/employee authorisation to canonical brand/event scopes. Extend to deals, registrations, tasks, commercial records, calendars, reports, website sources and all background jobs. Prevent direct-ID cross-scope access and preserve payment/registration links. Scope queries and writes on the server, not only the client.
2. Switch campaign and sequence targeting, consent changes, imports/exports, inbox attribution and routing to the independent marketing contact model. Historical jobs must retain stable IDs or a verified mapping. Verify sender identity and suppression per brand. Implement full edit, reassignment and deletion policies. Existing bulk-delete and reset behavior must be migrated intentionally.
3. Add brand/edition switches to the existing navigation, not new modules; integrate marketing lists into existing Email Campaigns. Add employee brand/event membership and test with each role.
4. Resolve legacy contacts spanning editions, distinguish past email-only imports from genuine leads (legacy data does not always contain sufficient provenance), migrate on an isolated backup copy, reconcile counts and balances, and switch runtime atomically. The shadow tables in this foundation are not a second live source of truth; the final migration must establish exactly one authoritative record set and safe backup/restore semantics.
5. Run full cross-brand and cross-edition API, payment, email, permissions, migration and restore regression tests; only then package a consolidated production upgrade. Keep original database and credentials out of GitHub.

No production changes are required for this increment.
