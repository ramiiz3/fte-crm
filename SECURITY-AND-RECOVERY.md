# FTE CRM 3.4 — Security & recovery

In Settings & data → Security & backups, administrators can create, verify and download complete SQLite snapshots and review/export the latest 200 security audit entries. Changes and failed requests, sensitive backup reads, logins and backup operations are logged without passwords, bodies or tokens. The audit is request-level, not a comprehensive record-diff log or tamper-proof log. Accounts can change their own password. Admins can revoke every session. This release invalidates existing sessions once; use the same credentials to log in again.

Automatic snapshots are created on first startup with an existing account (or after first setup), and every 24 hours while the server runs. The 14 most recent automatic copies are retained. Manual and pre-restore snapshots are not pruned. Default storage is data/backups. Snapshots include database content, but not source files, .env configuration or external provider records. Keep an encrypted off-device copy and separately protect .env. Local snapshots are not encrypted by this application. Production TLS, offsite backup scheduling and a full security review are still required.

## Offline restoration
1. Stop all CRM processes using Control+C. Download or locate the desired v3.4 .sqlite snapshot.
2. From the CRM project directory, execute:

    npm run restore -- "/absolute/path/to/backup.sqlite" --confirm-restore

3. A verified pre-restore recovery snapshot is created in the backup directory. The chosen snapshot is checked and staged before replacing the live database. Sessions are revoked, previously active website connections disabled, and pending email jobs/workflows placed in Review. Known suppression records from the current database are preserved.
4. Restart with npm start and sign in again. Review restored user accounts and passwords (these also revert to the snapshot); reset any obsolete credentials. Reconcile later payments, contacts, marketing consent, daily sending allowance and external Brevo sends before restarting automation or website integration. External provider data cannot be rolled back by restoring SQLite.

Only remove a stale data/.fte-running.lock after confirming its PID is no longer running. Never restore while the CRM is active. Keep backup files private.

Hosted v4.0.3 also records live instances in `.fte-hosted-presence.sqlite` and serializes hosted operations with `.fte-hosted-operations.sqlite`. Leave these private files in place. The restore tool checks the hosted presence registry as well as the legacy PID lock; stop every instance before recovery.

## Recovery after automatic workflow and payment updates
Offline restore and migration also quarantine automatic website workflows and pending acknowledgement jobs. Restore retains later SMTP unsubscribe links and attempts within the previous 24 hours for quota accounting. The restored database is still a historical snapshot: reconcile later registrations, payment receipts, invoices, consent changes and provider delivery logs before enabling website sources or outbound email. Start the restored instance with outbound disabled, never test a restore against the live production database, and keep the pre-restore recovery copy.
