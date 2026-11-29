# FTE CRM 3.3 — website capture & registrations

## Local setup
1. Create the event in Events, then open Registrations → Website connections → New website source.
2. Choose the event, capture mode (Lead or Registration), category and optionally a team member. A private bearer token is displayed once. Save it in a password manager or on the website backend, not in front-end JavaScript or an HTML field. Rotate it if lost or compromised.
3. Local test: while the CRM runs, in a separate VS Code terminal run the following on your Mac. The sample creates an actual CRM contact, so use test data. Delete test records separately if desired.

```bash
bash -c 'read -rsp "Private source token: " TOKEN; echo; curl -sS -X POST http://127.0.0.1:3000/api/capture/submit -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" --data '\''{"submissionId":"local-test-001","name":"Sample Attendee","email":"test@example.com","company":"Sample Company"}'\'''
```

The API returns `duplicate`, `contactCreated`, and `registrationCreated` on a new submission, or only `duplicate: true` on a replay. Use a stable unique submission ID (e.g. form ID + saved entry ID). A replay will not recreate a deleted record. Use a new ID for a distinct enquiry. A registration for an existing email and event is not created twice, and its existing status is preserved. New contacts default to no marketing consent; existing contact consent is unchanged. The default lead follow-up rule creates a task on the first contact if enabled. Existing contacts receive a website interaction note and an additional event association if needed. Registration mode creates a Pending registration, not a confirmed payment or ticket.

## Connecting a live website
The CRM still listens on localhost; do not expose the local development server directly. After production deployment with HTTPS and hardened auth, use the deployed CRM URL plus `/api/capture/submit`. The website's backend sends JSON using `Authorization: Bearer <private source token>`. Required string fields: `submissionId`, `name`, `email`. Optional strings: `company`, `phone`, `title`, `country`, `notes` (single-line values, no control characters; request max 16 KiB). The source fixes event/category/owner and cannot update other CRM records through the public endpoint. Preserve website submissions on the website; retry transient failures with the same submission ID and backoff. Do not retry permanent validation/auth failures until corrected. Rate limit: 120 authenticated requests/minute per source; add gateway IP/body rate limiting in production.

## WordPress / Forminator adapter example
Forminator supports webhook integrations; map the saved form entry to the normalized JSON fields and send with a private Authorization header using a server-side integration or trusted bridge. See https://wpmudev.com/docs/wpmu-dev-plugins/forminator/#webhook . Do not assume Forminator's raw webhook payload matches this API. If your integration cannot set headers, use a server-side bridge instead of placing the token in a URL. The following PHP function is a starter adapter to call **after a validated entry is saved**, not an automatically installed WordPress plugin. The particular form IDs and field mapping must be configured on the live website. Set the HTTPS URL and token in protected server configuration (e.g. wp-config.php). The integration must retain a failed submission for retry. Do not log the token or full payload.

```php
function fte_capture_saved_entry(array $normalized, string $url, string $token) {
    $response = wp_safe_remote_post($url, [
        'headers' => ['Authorization' => 'Bearer ' . $token, 'Content-Type' => 'application/json'],
        'body' => wp_json_encode($normalized), 'timeout' => 15,
        'redirection' => 0,
    ]);
    if (is_wp_error($response)) return $response;
    $status = wp_remote_retrieve_response_code($response);
    if ($status !== 200) return new WP_Error('fte_capture_failed', 'CRM returned HTTP ' . $status);
    return true;
}
```

## Operations
The registration table supports event filters, search, CSV export, confirmation and check-in. Admins can disable or rotate source tokens. Recent accepted submissions appear in Website connections. No emails, payment gateway validation, QR tickets or public registration forms are added by this update. The actual FTE website has not been modified or connected. Full SQLite backup includes the source hashes and receipt history; keep it private. The JSON export is not a complete restorable backup.

### Gateway Pro v2.5.21 payment reconciliation

Deploy the Stage 5 CRM patch first, then replace the existing Gateway Pro plugin with v2.5.21. Connected Registration sources reuse their current private tokens; they now also authorize recording verified settlements for their own Gateway Pro submission IDs. Keep these tokens private and rotate any exposed tokens. No new sidebar or settings are required. Each distinct Gateway Pro submission creates its own pending registration; the contact remains deduplicated by email. Repeated submission IDs return the original receipt. New verified live PayPal, Razorpay and Stripe payments queue a separate authenticated payment request; fully discounted registrations confirm without a payment ledger or paid invoice. Sandbox/test provider payments do not sync as revenue. The CRM matches the submission receipt, event, category and email, then atomically records the exact gross USD amount and transaction reference, creates the invoice and confirms the registration. WordPress retains the existing confirmation emails. CRM issuer name uses FutureTech Expo and existing business postal address if configured; check legal billing details before sending a client invoice. The provider capture date is used for PayPal when present; otherwise the verified payment recording date in UTC is used. Razorpay/Stripe use the existing ledger method Other (gateway name is recorded in invoice notes). The queue retries after temporary errors and appears in the existing Gateway Pro CRM Connection table. Previously saved payments, refunds, chargebacks and shared legacy registrations require manual review; no historical payment import or automatic tax calculation is performed. Live payment testing remains necessary. For financial tests without charging money, use a temporary fully covering promo restricted to a test and disable it immediately afterward; this tests the confirmation path, not paid invoice generation.
