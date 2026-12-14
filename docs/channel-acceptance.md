# Secondary channel acceptance

Reviewed 14 December 2026 against the linked first-party documentation. The eight providers below have **no live acceptance evidence from this run**. No accounts were connected and no external messages were sent. The test suite ran against PostgreSQL 17.12 using synthetic contacts, local HTTP injection and fixture responses. Provider pages describe available APIs. They cannot establish an installation’s entitlements.

## Read the evidence

- **Fixture** means a local test exercised the stated example. It does not cover every variation in a row.
- **Implemented** means the adapter has a code path that still needs provider acceptance.
- **Blocked** identifies an unsupported format, an explicit installation restriction or missing authorisation.
- **Live** would require an authorised end-to-end run with the selected provider and a consenting recipient. No row has that status.

Use `channels/registry` version `2026.12.v2` and match `secondaryAccounts[].id` to `channels/list`. The catalogue describes adapter features. Each account snapshot reports lifecycle state, check and subscription times, recorded scopes and formats allowed by local configuration. A null scope list means there is no recorded grant evidence. Demo, disconnected, configured, degraded, expired and revoked accounts expose no outbound formats. An available format still needs recipient consent, a permitted window and successful provider authorisation.

## Account access and inbound events

| Provider | Connection and account verification | Inbound evidence | Restrictions and outstanding acceptance |
| --- | --- | --- | --- |
| [Facebook Messenger](https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages) | Implemented Facebook Login, Page selection or direct Page token, Page ID check and subscribed apps | Fixture for raw Meta signatures, Page feed comments, messages, postbacks, referral and ad context. A referral alone cannot open a reply window. | Check the selected Page’s messaging task, scopes and webhook fields. No personal profiles. Page token renewal is manual. |
| [WhatsApp Cloud API](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages) | Fixture for Embedded Signup state, origin, FINISH and code pairing, WABA ownership, registration and removal. Implemented direct system user token. | Fixture for WABA and number binding, messages, media, button and list replies, ad attribution and template updates. Echo events cannot act as customer messages. | Embedded Signup needs a configured Meta app and signup ID. Uncertain registration remains configured. Verify the number with Meta before retrying. |
| [TikTok developer webhooks](https://developers.tiktok.com/doc/webhooks-verification) | Fixture for Login Kit selected open ID, required scopes, token rotation and signed app events. Implemented revoke and webhook-only mode. | Fixture for timestamped HMAC, [video list](https://developers.tiktok.com/doc/tiktok-api-v2-video-list/), tracked links and signup attribution. | Require user.info.basic and video.list for discovery. A developer grant cannot send or receive DMs. |
| [TikTok Business Messaging](https://business-api.tiktok.com/portal/docs) | Blocked by default. Only a separate sealed account-bound grant, installation switch, business status, valid expiry and eligible ISO country can pass the local gates. | Fixture for signed business ID binding, conversation and ad source, generation checks and deauthorisation at dispatch. | The public portal did not establish an approved partner payload, geographic coverage or reply window for this installation. Verify those against the partner contract before enabling. No generic Login Kit upgrade path. |
| [Telegram](https://core.telegram.org/bots/api) | Implemented getMe bot ID check and setWebhook with a secret header | Fixture for header verification, private commands, inline callback data and rejecting groups and bots. Implemented media retrieval and callback acknowledgement. | Confirm a user-initiated private conversation. Replies from inline-mode messages lacking a private chat are excluded. |
| [LINE](https://developers.line.biz/en/reference/messaging-api/) | Implemented bot info identity match. Configure the webhook separately in LINE Developers. | Fixture for raw-body HMAC, destination match, private active mode, group exclusion, file identifiers, postbacks and unfollow. Implemented provider attachment retrieval. | Confirm webhook enablement and bot identity. Unfollow blocks queued sends. |
| [Viber](https://developers.viber.com/docs/api/rest-bot-api/) | Implemented account info lookup and webhook registration using a commercial bot token | Fixture for signature, subscriber messages, exact 64-bit message tokens, unsubscribe and out-of-order suppression. Implemented inbound media links. | Requires commercial bot entitlement. No automatic welcome messages. |
| [Resend](https://resend.com/docs/webhooks/verify-webhooks-requests) | Implemented verified sending domain check. Set up inbound MX and a signed webhook. | Fixture for Svix signatures and timestamps, mailbox binding, bounce and complaint handling. Implemented [message retrieval](https://resend.com/docs/api-reference/emails/retrieve-received-email) with ID, sender and recipient checks. | Confirm inbound routing and full API key access. Only the first inbound attachment is retained as a reference. |
| [Twilio](https://www.twilio.com/docs/phone-numbers/api/incomingphonenumber-resource) | Fixture for exact number capability matching, including SMS-only and MMS-capable senders | Fixture for [signature verification](https://www.twilio.com/docs/usage/webhooks/webhooks-security), exact callback URL, duplicate form rejection, Account SID, number binding and STOP. Implemented [first MMS part retrieval](https://www.twilio.com/docs/messaging/guides/webhook-request). | Check regional sender registration and carrier restrictions. Recheck existing numbers under Channels to record MMS capability. |

## Outbound and reconciliation

The spacing column is the local minimum interval in milliseconds for an account slot. It is independent of provider quotas or per-recipient restrictions. A provider message ID records acceptance. Delivery requires a matching receipt. A network timeout after a write leaves an uncertain outcome for operator review.

| Provider | Send contract and fixture coverage | Receipts, retry and gaps | Spacing |
| --- | --- | --- | ---: |
| Messenger | Fixture for [one private text reply](https://developers.facebook.com/documentation/business-messaging/messenger-platform/discovery/private-replies) within seven days, media, buttons, quick replies, carousel and starter postbacks. Implemented publishing of conversation starters. | Fixture for delivery and read events. Further DMs require a user interaction in the 24-hour window. No automated public Page comment reply. | 200 |
| WhatsApp | Fixture for text, media captions, [reply buttons](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-reply-buttons-messages) and numbered [template](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview) parameters. Implemented approval recheck before send. | Fixture for status parsing and unsupported template rejection. Only approved utility or marketing text bodies with optional numbered variables. No authentication, rich components or outbound lists. Require opt-in for templates. Campaigns and replies outside 24 hours require templates. | 100 |
| TikTok | Fixture only for the conditional business text request. Local policy excludes the EEA, UK, Switzerland and US, blocks unassigned and retired codes and limits replies to 48 hours. | No delivery receipts, outbound media, comment replies or campaigns. Confirm the provider’s actual response format before accepting live traffic. | 200 |
| Telegram | Fixture for photo, video, audio and document requests, inline and reply keyboards. Implemented plain text sends. | No delivery or read receipts. Require an affirmative API result and a message ID. | 60 |
| LINE | Fixture for text, quick replies and [retry key reconciliation](https://developers.line.biz/en/docs/messaging-api/retrying-api-request/). | Only a keyed push with HTTP 409, an accepted request ID and one original message ID confirms earlier acceptance. Incomplete confirmation stays uncertain. No delivery receipt or outbound attachments. Local window 24 hours. | 200 |
| Viber | Fixture for text sends and message token preservation. No outbound media. Local window 24 hours. | Fixture for seen events. Implemented delivered and failed callbacks and status 12 throttling. A missing status cannot confirm success. | 200 |
| [Resend](https://resend.com/docs/api-reference/emails/send-email) | Fixture for plain text, per-message idempotency key and unsubscribe headers. Implemented HTTPS attachment paths. | Fixture for delivery, complaint suppression and [HTTP 409 conflicts](https://resend.com/docs/dashboard/emails/idempotency-keys). Check the original email in Resend before any replacement. | 500 |
| [Twilio](https://www.twilio.com/docs/messaging/api/message-resource) | Fixture for SMS, MMS URL and status callback construction. Media requires an affirmative MMS capability on this sender. | Fixture for undelivered status. Implemented sent, delivered and failed callbacks. An accepted SID alone cannot establish handset delivery. | 1000 |

Explicit throttling uses the worker retry path. Operator reconciliation and local disconnect are available across these accounts. TikTok Login Kit also attempts provider token revocation. For the other channels, separately remove webhook registrations and revoke tokens at the provider when retiring access. A local disconnect removes saved credentials and clears pending channel events.

## Reproduce the local checks

Use a dedicated empty PostgreSQL database, the normal test environment and no production credentials. From the repository root in Bash run the following commands.

```bash
npm run migrate
npm run typecheck
node --import tsx --test --test-concurrency=1 \
  test/{channels,channel-routing,social,v1-channels,whatsapp-signup,studio-whatsapp,secondary-channels}.integration.ts \
  test/{channels,social,v1-channels,secondary-channels}.test.ts
```

All 54 tests in this selection passed with zero skipped. The total includes shared registry, policy, Instagram and public-feed regression cases. The added cases in `test/secondary-channels.test.ts` and `test/secondary-channels.integration.ts` cover conflicting acknowledgements, malformed responses, unsupported templates, account isolation, region validation, MMS gating, media routing, postbacks and list replies.

## Live handover

1. Use an authorised workspace and recipient, a registered HTTPS origin and the account-specific instructions in [Connecting channels](channels.md). Record the channel, API version, redacted account reference, approved scopes, consent source and UTC start time.
2. Run one supported inbound example from the table. Check the signature, tenant, account, source, event timestamp and one inbox entry. Redeliver the same event through a supported provider test facility and verify that it cannot repeat the effect.
3. Send one permitted response and one supported attachment or interactive example. Match the provider ID to the recipient conversation. Capture a provider receipt where available. Use direct recipient confirmation separately when receipts are unavailable.
4. Verify an opt-out or takeover with pending work. For OAuth, check refresh and revocation. For static tokens, verify rotation and disconnect. Use a sandbox for intentional failures. Reconcile uncertain outcomes with provider records before replacing a message.
5. Retain only sanitised identifiers, times, outcomes and exceptions in the acceptance log. Keep credentials, signatures, message bodies, phone numbers, recipient details and raw webhooks out of the repository.
