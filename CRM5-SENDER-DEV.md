# CRM5 development increment 7 — sender isolation

Apply after Employee Access DEV. No production migration or actual sending. The isolated development server never runs the dispatch timer.

- FutureTech Expo continues to resolve its existing server SMTP variables. Other brands require dedicated server credentials (`CRM_BRAND_<BRAND_ID_UPPERCASE_WITH_UNDERSCORES>_SMTP_USER`, `SMTP_PASSWORD`, `SMTP_SENDER_NAME`, `SMTP_POSTAL_ADDRESS`, optional `SMTP_DAILY_LIMIT` with the same prefix). No fallback to FTE or Brevo. Reusing a sender across brands blocks that sender. No secrets in database or UI.
- Existing SMTP worker and sequence callbacks accept the campaign/workflow brand. Queued campaign content fingerprints include brand when present; switching brand or changing sender invalidates dispatch approval. Delivery quota stays per authenticated sender. Bootstrap delivery-history lists are filtered by scoped campaign IDs in development.
- Mocked transport tests validate that campaign sender and recipient match the selected brand and missing credentials fail closed. The shared unsubscribe suppression is retained conservatively across brands. Multi-mailbox polling/reply attribution, production API activation, migration and browser tests remain outstanding. Do not deploy yet.

Run `node --test brand-smtp-v5.test.mjs edition-v5.test.mjs workspace-v5.test.mjs` and `npm test`.
