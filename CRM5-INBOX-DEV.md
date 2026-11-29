# CRM5 development increment 8 — isolated mailbox and reply matching

Apply after Sender Isolation DEV. No production migration. The development server still runs in a fresh temporary database, binds to loopback and disables mail delivery and mailbox network access. The existing production v4 behavior is preserved.

- A brand mailbox factory uses only the selected brand's SMTP identity and stores mailbox data in brand-namespaced keys. Unconfigured or duplicate mailbox identities do not fall back to FTE. Legacy v4 mailboxes remain unchanged. A future migration must explicitly adopt the legacy FTE inbox history rather than silently dropping it.
- Reply matching for independent marketing contacts requires a submitted SMTP attempt, matching sender, recipient, brand, workflow and exact referenced message ID. No subject-only matching in v5. Automatic replies and duplicates do not stop workflows. Ambiguous CRM lead matches across editions are left unassigned. The callback supplies the matched workflow, event and brand; event-specific employee notification remains to be wired.
- Unified Inbox is available as a scoped, read-only preview in the development UI for administrators. Actual mailbox sync, compose, assignment and reply sending remain disabled. Attachment retrieval is scoped to the selected mailbox. No secrets are required for development.
- Tests use isolated SQLite and fake mailbox identities. No real mailbox access or SMTP delivery was performed. Production scheduler, brand-specific inbox migration, permissions for auxiliary APIs, full browser tests and rollout remain outstanding.

Run `node --test brand-inbox-v5.test.mjs brand-smtp-v5.test.mjs edition-v5.test.mjs workspace-v5.test.mjs` and `npm test`.
