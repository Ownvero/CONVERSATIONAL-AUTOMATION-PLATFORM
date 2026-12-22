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
| Instagram professional account | DMs, post and reel comments, story replies and mentions, postbacks, quick replies, seen events where supplied | Text, private comment reply, image, video, audio, buttons, quick replies, carousel, conversation starters | One private text reply per comment within seven days. Follow-ups need a user message within 24 hours. Unified Login can reply to entitled Live comments only during a verified active broadcast. No follower trigger. |
| Facebook Messenger | Page comments, DMs, postbacks, referrals, delivery and read events | One private text reply per comment, messages, attachments, buttons, quick replies, carousel, conversation starters | Seven days for the private reply. User-initiated 24-hour window for normal replies. No groups, personal profiles or broadcasts. |
| WhatsApp Cloud API | Messages, interactive replies, media, template status and delivery receipts | Text, media, up to three reply buttons, approved text templates with positional fields in Studio | Outside the service window and for campaigns, require an approved template and recorded consent. Only supported single-body formats. No rich or authentication templates for sending. |
| Telegram Bot API | Private messages, commands, media, callback data | Text, media, inline buttons, reply keyboard | Private positive chat IDs only. User starts the chat. No group ingestion or delivery receipts. |
| Resend | Received email, first attachment, delivery, failures, bounce and complaint events | Plain text, attachment, campaign unsubscribe headers | Verified domain, receiving MX, full-access key and signed webhook required. Bounces and complaints suppress the matched contact. |
| Twilio | SMS, first MMS attachment, delivery receipts | SMS or MMS, status callbacks | Registered E.164 sender with SMS capability. Availability and registration vary by country and carrier. |
| TikTok | Login Kit, profile, public video metrics, signed developer events and authorization removal | Tracked links and a conditional text reply adapter | Discovery never enables business messages. No grant bootstrap, posting, comment automation or broadcasts. |
| LINE | Active private messages, files, postbacks, unfollow | Text and quick replies | Official Account. Local 24-hour limit, no groups or broadcasts. |
| Viber | Private bot messages, media links, unsubscribe, delivery and seen receipts | Text | Commercial bot required. Local 24-hour limit, no welcome sends or broadcasts. |
| YouTube | Public top-level video comments and counts on demand | Open original thread on YouTube | Data API key. Read-only, no moderation or automatic responses. |
| Bluesky | Public original author posts, like and reply counts on demand | Open original post on Bluesky | Public AppView. Read-only, skips reposts and labeled posts. |
| Website chat | Owned embed | Inbox replies | Configure allowed sites under **Settings**. See [Inbox](inbox.md). |

Use one rich format per send. Instagram and Messenger attachments, WhatsApp audio, and carousels require a separate text message for any caption. The first supported incoming attachment is retained. Private Telegram, WhatsApp, LINE, Resend and Twilio attachments require an authenticated agent session and are fetched on demand with an 8 MiB cap. Availability follows the provider’s retention rules. Instagram and Messenger supply expiring HTTPS attachment links. No permanent import of remote media is performed.

## Instagram and Messenger

For **Instagram Unified Login**, use the [account setup and controlled testing guide](instagram-live.md). This path uses Graph v27.0, the installation-wide `/api/v1/instagram/webhook` callback, account assignment and a dedicated rule editor. Manual renewal requires a confirmed `business_management` grant. Verify actual permissions and provider delivery on the selected account.

For the separate legacy connectors, use [Instagram Business Login](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/) for a professional Instagram account and [Facebook Login](https://developers.facebook.com/docs/facebook-login/) for Pages. Graph requests target v23.0. Before deployment verify support for this version, permissions and the selected API product.

* In **Connect**, choose **Provider login**. Register the exact displayed redirect URI, `/api/v1/channels/oauth` on your origin. Supply an app ID and secret, or configure server-side `INSTAGRAM_APP_ID` and `INSTAGRAM_APP_SECRET` or `META_APP_ID` and `META_APP_SECRET`. These options do not confer managed partner status.
* For Instagram, use the **Instagram app ID** and **Instagram app secret** from **Instagram → API setup with Instagram business login** in the Meta app dashboard. Add the redirect URI under **Set up Instagram business login → Business login settings**. Do not use the Meta app ID shown at the top of the dashboard or in **App settings → Basic**. Instagram rejects it with “Invalid platform app”. To connect with the Meta app ID instead, the server operator configures Unified Login. See [Instagram installation](instagram-live.md).
* Save the one-time visible verification token before continuing. Complete the provider login in the same browser and select the authorized account within ten minutes. The chooser lists the Instagram profile or up to 100 Pages returned by the provider. An expiring state binds the redirect to the initiating workspace and administrator. Only account names and IDs reach the chooser.
* Instagram requests `instagram_business_basic`, `instagram_business_manage_comments` and `instagram_business_manage_messages`. Messenger requests `pages_show_list`, `pages_messaging`, `pages_manage_metadata`, `pages_read_engagement` and `pages_read_user_content`. Use app review and test roles as required by Meta.
* Alternatively, **Access token** accepts the matching Instagram user or Page access token, app secret and verification token. Store the professional account or Page ID, never a human user’s general Facebook ID.
* In the Meta dashboard set the webhook callback to `/api/v1/channels/hooks/{workspaceId}/meta` and supply the saved verification token. Select Instagram comments, messages, postbacks and seen events or Facebook Page `feed`, Messenger messages, postbacks, referrals, deliveries and reads. Choose **Register webhook** to subscribe the account. All configured Meta accounts in a workspace share one URL. Use distinct apps for separate workspace callbacks unless the provider supports the necessary routing. Cross-workspace routing of a single shared app is unavailable.
* Use **Conversation starters** to publish up to four questions. Configure a keyword trigger matching a question or reply. For comment acquisition choose an Instagram comment trigger, optionally specify a media ID, send one text response, then wait for a direct reply before continuing. Verify [private reply restrictions](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/messaging-api/private-replies/).
* Instagram OAuth exchanges the code for a long-lived token and schedules refresh 14 days before expiry. Manual refresh is available for eligible long-lived Instagram tokens. Page access is obtained from the extended Facebook authorization. Reconnect after revocation or expiry for credentials without a supported refresh grant. Direct token expiry is unknown until refreshed or checked.

### Facebook Page comments

Start with **Templates → Facebook comment to lead**. The template matches QUOTE in a comment, asks for a project description privately and waits up to a day. A reply saves the project field, applies the **Quote requested** tag and sends a confirmation. Without a reply the flow ends. Use the post ID filter to restrict it to one offer.

The adapter accepts new Page feed comments with an identified author, a comment ID and a creation time. It excludes actions such as edits and messages from the Page itself. The initial private reply addresses `recipient.comment_id` and consumes one opportunity for that comment across both agents and automations. A delayed webhook cannot extend the seven-day limit. Test that the commenting account and subsequent Messenger reply resolve to the same scoped identity on the selected Page. A mismatch requires investigation. Never merge profiles by display name. See [Meta private replies](https://developers.facebook.com/documentation/business-messaging/messenger-platform/discovery/private-replies).

## WhatsApp

Use the [Cloud API](https://developers.facebook.com/docs/whatsapp/cloud-api/) with a system user token, phone number ID, WhatsApp Business account ID, app secret and verification token. Grant messaging and business management permissions to the app and system user. Ownvero Chat checks the first 100 phone numbers returned for that business. Configure the shared Meta callback, enable messages and template status updates, then register the account.

For an authorized Tech Provider configuration, use **Embedded Signup** with `META_APP_ID`, `META_APP_SECRET`, `WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID` and an exact HTTPS origin. See [Meta’s implementation guide](https://developers.facebook.com/docs/whatsapp/embedded-signup/implementation/) and [customer onboarding](https://developers.facebook.com/docs/whatsapp/embedded-signup/onboarding-customers-as-a-tech-provider/). The admin initiates the SDK frame. A single-use state binds the code exchange, WABA and phone number to this workspace. Confirm the webhook subscription before registration. Never record the PIN. Check the number in WhatsApp Manager before retrying any ambiguous registration. One Cloud API number per handshake. Coexistence, billing delegation and multi-WABA onboarding are outside this build. Enable [account updates](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/account_update) for partner removal.

Under **Message templates**, sync existing templates or submit static utility or marketing text for approval. Use lowercase names with digits or underscores and provider language codes such as `en_US`. A sync reads up to 1,000 records. Complete syncs mark missing templates removed. Manage advanced formats, edits and deletion in WhatsApp Manager. Use approved static text in campaigns. Studio also supports sequential numeric body variables in eligible approved templates. See [the inspector](editor.md#edit-the-canvas). The worker reads the provider template again immediately before dispatch and checks the identifier, body, language and approval. The contact must have recorded opt-in for template use. Provider fees and additional content rules still apply.

## Telegram, email and SMS

* **Telegram** — Create a bot through BotFather. The numeric prefix of the token is its bot ID. Save both, then select **Register webhook**. This replaces the bot’s existing webhook and passes a generated secret using [setWebhook](https://core.telegram.org/bots/api#setwebhook). A private `/start` command can carry a referral value.
* **Resend** — Verify the sending domain, configure inbound mail reception and create a [signed webhook](https://resend.com/docs/webhooks/verify-webhooks-requests) using the URL shown during setup, ending in `/{workspaceId}/email`. Subscribe to received, sent, delivered, bounced, complained, suppressed and failed events. Supply the matching address, full-access API key and webhook signing secret. The domain check covers the first 100 domains. A webhook authenticates the provider. Do not rely on an email From address for sensitive identity verification.
* **Twilio** — Enter your sender number, Account SID and auth token. Configure inbound messaging as HTTP POST to the exact callback in **Account details**. No query parameters are accepted. The worker includes that same URL as the delivery callback. Review [Twilio signature validation](https://www.twilio.com/docs/usage/webhooks/webhooks-security) and local opt-in rules.

## TikTok

1. Register [Login Kit for Web](https://developers.tiktok.com/doc/login-kit-web/) and Display API access. Register the exact HTTPS redirect URI ending in `/api/v1/channels/oauth`. Request `user.info.basic` and `video.list`. The TikTok client key maps to `TIKTOK_APP_ID` and the secret to `TIKTOK_APP_SECRET` when configured by the operator.
2. Select **Provider login**, authorize the account and confirm the profile. The server validates the granted scopes and open ID. It encrypts the access and refresh credentials and schedules renewal. Disconnect requests revocation. If revocation fails, remove the grant in TikTok too.
3. In **Public TikTok videos**, inspect up to 20 videos per page. **Refresh videos** reads current views, likes, comment counts and shares. **Create lead link** pre-fills a campaign name with the video ID. Share the URL where TikTok permits links, such as an eligible profile. Never infer who watched a video from these totals.
4. Register the displayed callback in the developer app for signed app events. **Webhook only** accepts a client key and secret without a user grant. This mode has no profile or video access. A matching key and [valid signature](https://developers.tiktok.com/doc/webhooks-verification) within five minutes are required. Authorization removal disables the applicable connection. Developer events stay outside the inbox and workflow engine.

TikTok Business Messaging requires a separately verified API contract and access. The conditional inbound and reply code requires a separate account-specific business credential, an eligible region and `TIKTOK_MESSAGING_APPROVED=true`. This build lacks an independently verified partner onboarding contract. Leave disabled. Do not reuse Login Kit tokens.

## LINE and Viber

* **LINE** requires the bot user ID (`U` followed by 32 hexadecimal characters), channel access token and channel secret. Enter the callback in LINE Developers Console, verify it, enable webhooks and disable conflicting automatic replies. Signed private messages and postbacks can start a conversation. Sends carry a stable retry key.
* **Viber** requires an approved bot ID beginning with `pa:` and its bot token. **Register webhook** replaces the existing URL. Confirm the signed callback with Viber before testing. Numeric message tokens retain their full precision when linked to delivery and read receipts.

Both adapters stop a queued message after unfollow or unsubscribe, even if the revocation arrived before the original message. Verify permission before any reactivation.

## YouTube and Bluesky

Provide a YouTube channel ID beginning with `UC` and a restricted Data API v3 key. For Bluesky enter the public handle without `@`. The adapter pins its decentralized identifier and checks for reassignment. Reviewing a public feed gives no proof of account control. Open the original item for any reply or create a separate tracked URL. Pages contain up to 20 items before filtering. Public authors are kept out of the contact directory.

## Social lead links

1. Publish a [signup form](crm.md#capture-and-qualify-leads) in **Campaigns**. Open **Channels → Social lead links** and choose the form.
2. Choose one of 26 named networks or **Other**. Use a different campaign name for each placement, for example “Launch video 2” or “Profile bio”. Create the link and copy it or download its QR code.
3. Share manually where links are allowed. LinkedIn, X, Snapchat, Pinterest, Threads, Reddit, Discord and other networks can use this path without a connected inbox. The attribution comes from the link and follows it if someone reshares it.
4. Filter **Performance** by network. Visits count form loads, including repeat loads and bots. Signups count retained submissions. Qualified counts people whose current stage is Qualified. The signup rate divides submissions by loads. Opt-in requests require verification. A submission creates a contact and can start a form workflow. It provides no channel identity or automatic permission to market.
5. **Pause** blocks both new loads and submissions already under way while paused. A closed form blocks all its links. Resume only after checking the offer and privacy notice.

## API and recovery

Use POST `/api/v1/channels/{action}` with an authenticated workspace session. Channel administration is unavailable to API keys. Most account actions take `connectionId`. The website UI handles the interactive OAuth redirect, which needs the initiating browser cookie.

| Minimum role | Actions | Purpose |
|---|---|---|
| Viewer | `list` | Account names, access state, check times and pending event counts |
| Agent | `templates` | Read templates, optionally filtered by connection ID |
| Admin | `setup`, `oauth`, `select`, `connect` | Account onboarding and selection |
| Admin | `check`, `refresh`, `subscribe`, `disconnect`, `starters` | Access, webhook and starter management |
| Admin | `sync`, `submit` | WhatsApp template catalog and submission |
| Admin | `videos`, `feed` | Read an authorized TikTok video page or a public YouTube or Bluesky page using `connectionId` and an optional cursor |

Meta and email callbacks share a URL per workspace and product. Other providers use `/api/v1/channels/hooks/{workspaceId}/{connectionId}`. Webhooks accept up to 2 MiB and authenticate before durable enqueue. Signatures cover raw bytes where applicable. Twilio signs the public URL and sorted fields. Telegram authenticates its secret header. The normalized payload is encrypted in `channel_events`. Jobs contain only the event row identifier. An opaque per-connection digest deduplicates retries. The worker writes inbox changes in a transaction and erases the payload on success. Inspect failed jobs and resolve credential problems before replay. Disconnecting removes local credentials and discards pending events. Also revoke provider access and remove obsolete callbacks in the provider dashboard.

Delivery uses a committed send intent, account pacing and provider-specific payloads. A provider throttle can retry. Ambiguous network or server outcomes require operator reconciliation to avoid duplicates. Resend uses a stable idempotency key. Receipt updates require the matching connection and provider message ID or conversation watermark. A read event records `meta.readAt` and preserves delivered status.

## Verification scope

Run `npm test` and `npm run test:integration` on a migrated, isolated database. The channel and social suites cover provider signatures, read-only feed filtering, outbound request construction, unsupported actions, response ambiguity, PostgreSQL webhook races and isolation, OAuth state misuse, account-scoped receipts, suppression and template guards. The demo browser journey is in `e2e/channels.spec.ts`. The automated tests use fixtures for provider calls. Provider authorization, subscription, template approval, media retrieval, real recipients, delivery and token renewal still require staging verification. Never infer production readiness from fixture results.
