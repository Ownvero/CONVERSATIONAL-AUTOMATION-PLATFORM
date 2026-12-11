# Connecting channels

Workspace owners and administrators manage accounts under **Channels**. **Compare capabilities** lists receiving, sending and policy limits. A connection check confirms credential access to an account. It cannot establish partner approval, inbox permissions, consent, end-to-end delivery or regional compliance. All external integrations still require controlled tests with authorized accounts. Demo workspaces keep messaging local and block provider setup, downloads and delivery.

## Before connecting

1. Configure a public HTTPS `APP_ORIGIN`. Forward requests to the web process without modifying webhook bodies or query parameters. Keep query strings, authorization headers, cookies, body contents and Telegram token paths out of proxy and tracing logs.
2. Use the same 32-byte hexadecimal `MASTER_KEY` on API and worker processes. Back it up separately from PostgreSQL. Rotating the key requires re-encrypting existing ciphertext.
3. Start the API and worker, sign into a live workspace and select a provider. Give the account a recognizable display name. Reusing a provider and account ID replaces its stored credentials. Review onboarding notices before replacing an existing webhook.
4. Register the callback shown in the account panel. Send a test from an authorized recipient. Confirm **Last webhook event**, the correct inbox thread, a single reply and any available delivery receipt. Validate opt-out before enabling campaigns.

## Capabilities

| Provider | Incoming | Outgoing | Limits and approval |
|---|---|---|---|
| Instagram professional account | DMs, post and reel comments, story replies and mentions, postbacks, quick replies, seen events where supplied | Text, private comment reply, image, video, audio, buttons, quick replies, carousel, conversation starters | One private text reply per comment within seven days. Follow-ups need a user message within 24 hours. No Live, follower events or partner-only features. |
| Messenger Page | DMs, postbacks, referrals, delivery and read events | Text, attachments, buttons, quick replies, carousel, conversation starters | User-initiated 24-hour window. No broadcasts here. |
| WhatsApp Cloud API | Messages, interactive replies, media, template status and delivery receipts | Text, media, up to three reply buttons, approved static text templates | Outside the service window and for campaigns, require an approved template and recorded consent. No variable, rich or authentication templates for sending. |
| Telegram Bot API | Private messages, commands, media, callback data | Text, media, inline buttons, reply keyboard | Private positive chat IDs only. User starts the chat. No group ingestion or delivery receipts. |
| Resend | Received email, first attachment, delivery, failures, bounce and complaint events | Plain text, attachment, campaign unsubscribe headers | Verified domain, receiving MX, full-access key and signed webhook required. Bounces and complaints suppress the matched contact. |
| Twilio | SMS, first MMS attachment, delivery receipts | SMS or MMS, status callbacks | Registered E.164 sender with SMS capability. Availability and registration vary by country and carrier. |
| TikTok | Signed developer event tracking, authorization removal | Disabled | No verified business DM contract or partner approval. Developer events never become inbox messages or workflow triggers. |
| Website chat | Owned embed | Inbox replies | Configure allowed sites under **Settings**. See [Inbox](inbox.md). |

Use one rich format per send. Instagram and Messenger attachments, WhatsApp audio, and carousels require a separate text message for any caption. The first supported incoming attachment is retained. Private Telegram, WhatsApp, Resend and Twilio attachments require an authenticated agent session and are fetched on demand with an 8 MiB cap. Availability follows the provider’s retention rules. Instagram and Messenger supply expiring HTTPS attachment links. No permanent import of remote media is performed.

## Instagram and Messenger

Use [Instagram Business Login](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/) for a professional Instagram account and [Facebook Login](https://developers.facebook.com/docs/facebook-login/) for Pages. Graph requests target v23.0. Before deployment verify support for this version, permissions and the selected API product.

* In **Connect**, choose **Provider login**. Register the exact displayed redirect URI, `/api/v1/channels/oauth` on your origin. Supply an app ID and secret, or configure server-side `INSTAGRAM_APP_ID` and `INSTAGRAM_APP_SECRET` or `META_APP_ID` and `META_APP_SECRET`. These options do not confer managed partner status.
* Save the one-time visible verification token before continuing. Complete the provider login in the same browser and select the authorized account within ten minutes. The chooser lists the Instagram profile or up to 100 Pages returned by the provider. An expiring state binds the redirect to the initiating workspace and administrator. Only account names and IDs reach the chooser.
* Instagram requests `instagram_business_basic`, `instagram_business_manage_comments` and `instagram_business_manage_messages`. Messenger requests `pages_show_list`, `pages_messaging`, `pages_manage_metadata` and `pages_read_engagement`. Use app review and test roles as required by Meta.
* Alternatively, **Access token** accepts the matching Instagram user or Page access token, app secret and verification token. Store the professional account or Page ID, never a human user’s general Facebook ID.
* In the Meta dashboard set the webhook callback to `/api/v1/channels/hooks/{workspaceId}/meta` and supply the saved verification token. Select Instagram comments, messages, postbacks and seen events or Messenger messages, postbacks, referrals, deliveries and reads. Choose **Register webhook** to subscribe the account. All configured Meta accounts in a workspace share one URL. Use distinct apps for separate workspace callbacks unless the provider supports the necessary routing. Cross-workspace routing of a single shared app is unavailable.
* Use **Conversation starters** to publish up to four questions. Configure a keyword trigger matching a question or reply. For comment acquisition choose an Instagram comment trigger, optionally specify a media ID, send one text response, then wait for a direct reply before continuing. Verify [private reply restrictions](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/messaging-api/private-replies/).
* Instagram OAuth exchanges the code for a long-lived token and schedules refresh 14 days before expiry. Manual refresh is available for eligible long-lived Instagram tokens. Page access is obtained from the extended Facebook authorization. Reconnect after revocation or expiry for credentials without a supported refresh grant. Direct token expiry is unknown until refreshed or checked.

## WhatsApp

Use the [Cloud API](https://developers.facebook.com/docs/whatsapp/cloud-api/) with a system user token, phone number ID, WhatsApp Business account ID, app secret and verification token. Grant messaging and business management permissions to the app and system user. Ownvero checks the first 100 phone numbers returned for that business. Configure the shared Meta callback, enable messages and template status updates, then register the account. Embedded signup and partner-managed provisioning require separate authorization and are unavailable here.

Under **Message templates**, sync existing templates or submit static utility or marketing text for approval. Use lowercase names with digits or underscores and provider language codes such as `en_US`. A sync reads up to 1,000 records. Complete syncs mark missing templates removed. Manage advanced formats, edits and deletion in WhatsApp Manager. Only an approved, usable static body can be selected for a send. The worker reads the provider template again immediately before dispatch and checks the identifier, body, language and approval. The contact must have recorded opt-in for template use. Provider fees and additional content rules still apply.

## Telegram, email, SMS and TikTok

* **Telegram** — Create a bot through BotFather. The numeric prefix of the token is its bot ID. Save both, then select **Register webhook**. This replaces the bot’s existing webhook and passes a generated secret using [setWebhook](https://core.telegram.org/bots/api#setwebhook). A private `/start` command can carry a referral value.
* **Resend** — Verify the sending domain, configure inbound mail reception and create a [signed webhook](https://resend.com/docs/webhooks/verify-webhooks-requests) using the URL shown during setup, ending in `/{workspaceId}/email`. Subscribe to received, sent, delivered, bounced, complained, suppressed and failed events. Supply the matching address, full-access API key and webhook signing secret. The domain check covers the first 100 domains. A webhook authenticates the provider. Do not rely on an email From address for sensitive identity verification.
* **Twilio** — Enter your sender number, Account SID and auth token. Configure inbound messaging as HTTP POST to the exact callback in **Account details**. No query parameters are accepted. The worker includes that same URL as the delivery callback. Review [Twilio signature validation](https://www.twilio.com/docs/usage/webhooks/webhooks-security) and local opt-in rules.
* **TikTok** — Supply a developer client key and secret and register the account callback. [Signature verification](https://developers.tiktok.com/doc/webhooks-verification) requires a valid HMAC within five minutes and a matching client key. The last accepted event appears on the account. Authorization removal flags the connection. No partner-only message shapes or permissions are assumed.

## API and recovery

Use POST `/api/v1/channels/{action}` with the workspace session or an appropriately scoped API key. Most account actions take `connectionId`. The website UI handles the interactive OAuth redirect, which needs the initiating browser cookie.

| Minimum role | Actions | Purpose |
|---|---|---|
| Viewer | `list` | Account names, access state, check times and pending event counts |
| Agent | `templates` | Read templates, optionally filtered by connection ID |
| Admin | `setup`, `oauth`, `select`, `connect` | Account onboarding and selection |
| Admin | `check`, `refresh`, `subscribe`, `disconnect`, `starters` | Access, webhook and starter management |
| Admin | `sync`, `submit` | WhatsApp template catalog and submission |

Meta and email callbacks share a URL per workspace and product. Other providers use `/api/v1/channels/hooks/{workspaceId}/{connectionId}`. Webhooks accept up to 2 MiB and authenticate before durable enqueue. Signatures cover raw bytes where applicable. Twilio signs the public URL and sorted fields. Telegram authenticates its secret header. The normalized payload is encrypted in `channel_events`. Jobs contain only the event row identifier. An opaque per-connection digest deduplicates retries. The worker writes inbox changes in a transaction and erases the payload on success. Inspect failed jobs and resolve credential problems before replay. Disconnecting removes local credentials and discards pending events. Also revoke provider access and remove obsolete callbacks in the provider dashboard.

Delivery uses a committed send intent, account pacing and provider-specific payloads. A provider throttle can retry. Ambiguous network or server outcomes require operator reconciliation to avoid duplicates. Resend uses a stable idempotency key. Receipt updates require the matching connection and provider message ID or conversation watermark. A read event records `meta.readAt` and preserves delivered status.

## Verification scope

Run `node --import tsx --test test/channels.test.ts test/channels.integration.ts` after migration. The local suite passed 15 unit tests and 5 PostgreSQL integration tests. They cover signed fixtures for the seven external providers, outbound request construction, unsupported actions, response ambiguity, PostgreSQL webhook races and isolation, OAuth state misuse, account-scoped receipts, suppression and template guards. The demo browser journey is in `e2e/channels.spec.ts`. The tests use no live accounts. Provider authorization, subscription, template approval, media retrieval, real recipients, delivery and token renewal still require staging verification. Never infer production readiness from fixture results.
