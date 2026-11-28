# Hostinger SMTP campaigns (v4.0.9)

This is an optional delivery provider. Existing Brevo campaigns, invoices and follow-up sequences retain their original provider; no existing queued message is switched automatically. Keep Brevo settings intact.

## One-time setup

In the Hostinger Node.js application's environment variables, set `CRM_SMTP_USER=info@futuretechexpo.org` and `CRM_SMTP_PASSWORD` to the actual mailbox password. The fixed TLS server is smtp.hostinger.com:465. Never commit passwords or paste them into chat. `CRM_OUTBOUND_ENABLED=1` is required for sending; review queued campaigns first. The sender name defaults to FutureTech Expo. A business mailing address is required for actual marketing campaigns, not for test emails: set `CRM_SMTP_POSTAL_ADDRESS` if `BREVO_POSTAL_ADDRESS` is not already set. The existing HTTPS CRM public origin is used for unsubscribe links.

`CRM_SMTP_DAILY_LIMIT` defaults to 80 in any rolling 24 hours, conservatively below the current 100/day mailbox plan. Set it to a lower value if you use the mailbox for ordinary correspondence. It covers SMTP attempts made in the CRM marketing module, including tests and ambiguous failures; it cannot count sends made outside that module. Hostinger independently enforces its actual limits. After upgrading the plan and confirming its permitted marketing throughput, set the variable to a value within the upgraded quota (supported range 1–3000), leaving capacity for normal mail. Do not rotate accounts or use BCC to bypass limits. Hostinger permits solicited mail; confirm its policy for higher volume before bulk sending.

## Campaign workflow

1. Create or edit a draft, choose **Hostinger SMTP** under Send using, then save title, subject and content.
2. Select audience categories; only eligible, opted-in, locally non-suppressed recipients qualify. Import all previous provider opt-outs/bounces into the CRM before sending through SMTP, using `marketingStatus=Unsubscribed` in the import or local suppression in Settings. Do not re-subscribe suppressed recipients.
3. Send a test to one address you control. SMTP test does not require a Brevo contact/list. Check that the message arrives before final approval. Changing provider, sender or content invalidates the prior SMTP test.
4. Review recipients and confirm scheduling. The campaign stays pinned to SMTP and the approved sender, and each recipient receives a separate message. No fallback provider is used.

The existing protected cron endpoint processes at most one SMTP recipient per tick. A 5-minute cron yields at most 288 attempts/day, even if the mailbox allowance is higher; after upgrading, use a shorter supported interval or redesign the dedicated worker for higher throughput. Confirm scheduler logs and use a two-recipient opted-in test category before real campaigns. Campaign limit remains 5,000 recipients per campaign. Sending is paced, and the queue checks the original approved audience and current local opt-outs before each send. Failed or uncertain sends pause the campaign; review Hostinger Email Logs before retrying. Never recreate an uncertain campaign blindly.

Unsubscribe links are generated from random tokens, and recipients can opt out without login (GET only shows confirmation; explicit POST suppresses). SMTP reports show submissions, not guaranteed delivery, opens, clicks or automatic bounce processing. Use Hostinger Email Logs and manually suppress hard bounces. SMTP mail does not include a provider advertising logo from the CRM. Brevo retains its existing analytics and provider suppression handling.

This update is additive and does not replace the private database. Confirm `/api/health` reports 4.0.9 before selecting SMTP. The Nodemailer dependency is installed by the hosting build from package.json. Real mailbox login, DNS authentication, SMTP delivery and cron require live testing.
