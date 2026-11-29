# CRM 5 development increment 9

Apply after Brand Inbox DEV. This does not enable live delivery or upgrade the existing database. The normal production server still uses the existing v4 implementation. CRM5_DEV remains isolated and outbound-disabled.

- Exact matching replies create a high-priority task in the workflow's edition, linked to the unique matching lead if present. Assign only an active employee with access to that edition and task permission. Ambiguous brand-wide replies without a unique lead cannot be automatically assigned. The existing task notifications now respect the selected brand, edition and employee visibility; marking notifications read is scoped too.
- `node migration-rehearsal-v5.mjs /path/to/verified-backup.sqlite` checks a v4 backup in read-only mode and rehearses the foundation import on a private temporary SQLite copy. It reports aggregate counts and unresolved event conflicts without retaining the temporary copy or disclosing contact data. It is not a production migration. Legacy marketing-only contacts are counted but not deleted or guessed into events. Existing records and queue history still need a coordinated production cutover.
- Run `node --test workspace-v5.test.mjs edition-v5.test.mjs brand-smtp-v5.test.mjs brand-inbox-v5.test.mjs reply-followup-v5.test.mjs migration-rehearsal-v5.test.mjs` plus `npm test`.
