# CRM 5 development increment 6 — employee event access

Apply after Marketing Integration DEV. This is an isolated development runtime, not a production release. It does not migrate or open the live database, and real email sending remains disabled.

- In the existing employee access window, administrators can assign editions from all brands to an active non-admin account. The selected edition list replaces previous grants. An empty selection revokes edition access. No new sidebar menu.
- Members with the corresponding existing write permission can edit basic fields of their assigned CRM leads and tasks from the scoped workspace. The server verifies the stored owner, current event grant, brand and optional selected edition for every edit. Staff cannot change event, owner, linked records, recipient email or marketing consent through this route. Other staff writes and auxiliary endpoints remain disabled in development.
- The HTTP integration test checks valid lead and task edits, unauthorized record access, brand and edition mismatches, protected field changes and revoked grants.

Run `node --test edition-v5.test.mjs workspace-v5.test.mjs` and `npm test`. UI syntax checked; browser and live deployment tests remain outstanding.

Remaining work: brand-specific SMTP and inbox attribution, complete scoped APIs, production migration and recovery, and browser/regression testing. Do not deploy this patch as a finished CRM 5.0.
