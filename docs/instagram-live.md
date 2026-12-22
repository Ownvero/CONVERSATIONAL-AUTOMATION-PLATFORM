# Ownvero Chat · Instagram installation

Start with the original ZIP. **Open `START-HERE.html` after extraction** for the command and exact addresses for your domain. You can also use this guide on its own. The package builds from source. Internet access is needed for Docker images and npm packages during installation, and for Meta when connecting Instagram.

## 1. Choose a home for the app

One installation runs a web app, API, persistent PostgreSQL database, continuous worker and, on the public server, a Caddy HTTPS proxy. The worker drains queued jobs and resumes after a restart. There is no per-contact fee in this software. The server operator is responsible for hosting, maintenance, backups and the Meta business application.

| Choice | What to budget | Use |
| --- | --- | --- |
| Laptop with Docker | Existing hardware and any applicable Docker Desktop licence | Private evaluation with real logins. No external Instagram connection. |
| Existing always-on Linux server | Potentially no new hosting bill if there's room | Preferred if a public domain, TLS, storage, monitoring and backup capacity already exist. |
| [AWS Lightsail Linux with public IPv4](https://aws.amazon.com/lightsail/pricing/) | $24/month for 2 vCPUs and 4 GB RAM, or $44 for 8 GB | One server for a pilot. |
| [DigitalOcean Basic Droplet](https://www.digitalocean.com/pricing/droplets) | $24/month for 2 vCPUs and 4 GiB, or $48 for 4 vCPUs and 8 GiB | One server with the same Compose setup. |

Prices are US dollars at the time of checking. Check the selected region, taxes, domain, backups, bandwidth and any other charges before ordering. No purchase is part of the installer. A 4 GB machine is a starting estimate. Allow more memory for builds and ensure sufficient free disk for the images, database and restores.

This package does not require Vercel. [Hobby terms](https://vercel.com/legal/terms) restrict use to personal or non-commercial projects. [Cron](https://vercel.com/docs/cron-jobs/usage-and-pricing) runs at most daily on Hobby. [Pro](https://vercel.com/docs/plans/pro) starts at $20/month plus applicable usage. [Function duration limits](https://vercel.com/docs/functions/limitations) still apply. Moving to Pro by itself would not host this continuous worker, PostgreSQL and event listener.

## 2. Install without sample data

1. Download the ZIP, extract it and keep an untouched copy. Give your team the original ZIP. Never share a configured directory, a database dump, the owner password or a Meta app secret.
2. For a laptop, install Docker Desktop or Docker Engine with Compose v2. On Windows use an Ubuntu WSL terminal with Docker integration. For a public installation use a Linux server with [Docker Engine and Compose](https://docs.docker.com/engine/install/), a POSIX shell and OpenSSL. Use an ordinary account authorised to run Docker.
3. For a public server, pick a hostname you control. In your DNS provider select **Add record → A**, enter your subdomain and the server's public IPv4 address. Only add an AAAA record if IPv6 is routed. Allow inbound TCP 80 and 443 to Caddy. Restrict management access. Keep PostgreSQL and the API private. If a reverse proxy already owns ports 80 and 443, have the operator use that proxy instead of starting a second one.
4. In Terminal, change to the folder containing `install.sh`. Run **one** of the commands below, substituting your real owner address and hostname. The interactive alternative is `sh install.sh`.

**Private laptop**

```sh
sh install.sh local owner@example.com
```

**Public server**

```sh
sh install.sh server owner@example.com chat.example.com
```

5. Let the build and internal checks finish. If a build stops, fix the reported issue and run `sh install.sh resume` from the same folder. This preserves the original settings, credentials and database volume. The laptop address is `http://localhost:3700`. On the server use the selected HTTPS address. The server and laptop use distinct Docker projects, images and PostgreSQL volumes. Use separate extracted folders. The laptop installation does not migrate personal records or passwords to the server.
6. Show hidden files. Open `.env.instagram` in a private editor and sign in with `ADMIN_EMAIL` and the generated `ADMIN_PASSWORD`. In **Settings → General → Your account** change the password. Store the private settings and `MASTER_KEY` securely. Losing the key prevents recovery of encrypted credentials. A clean installation shows no conversations, connections or demo data.
7. Run the checks below. The one-shot migration exits with code 0. The remaining services should be healthy. Before configuring Meta or the privacy contact, the checker flags missing public requirements. The checker tests the database, worker heartbeat, sign-in requirement and rejection of unsigned webhooks. On a public server it also checks the HTTPS routes, privacy pages and Meta settings format. With those settings present, it signs an empty event and submits it internally. These checks do not contact Meta, test App Review or deliver messages.

```sh
sh install.sh check
```

Use the Instagram Compose wrapper for this installation. It selects the right project, settings and volumes. Keep `PREVIEW=false` and `NEXT_PUBLIC_OWNVERO_DEMO` off. The archive contains the wider platform's sample generator for development. The Instagram installer never calls it. Do not run `npm run build:demo` for this deployment.

### Try the workspace without sending anything

1. Sign in as the owner. On a new installation, open **Overview**. **Worker online** means the worker has recently checked in. **Sending off** is expected.
2. Under **Try a comment**, select **GUIDE**. The example should show a single private reply with a link. Select **Guidebook** to confirm it does not match. Try the hashtag and **Simulate a blocked DM**. This example runs only in your browser.
3. Click **View setup** to see the server settings still needed for Meta. The connect button stays disabled until configuration is ready.
4. Once connected, choose **Channels → Instagram** to review the actual rule and activity. A reply under **Accepted** means Meta returned a message reference. Confirm delivery separately on the receiving Instagram account.

![First sign-in on the self-hosted app](instagram-overview.png)

## 3. Set up the Meta app

Use a public HTTPS host with valid DNS and a trusted certificate. The example hostname below is reserved for documentation. Replace it everywhere. **Do not use the Vercel demo URL**. The checker prints the actual addresses.

| Field | Example for `chat.example.com` |
| --- | --- |
| App domain | `chat.example.com` |
| Login and website URL | `https://chat.example.com/` |
| Redirect URL / valid OAuth redirect URI | `https://chat.example.com/api/v1/channels/oauth` |
| Instagram webhook callback | `https://chat.example.com/api/v1/instagram/webhook` |
| Privacy policy URL | `https://chat.example.com/privacy` |
| User data deletion instructions | `https://chat.example.com/data-deletion` |
| Health check | `https://chat.example.com/api/v1/health` |

1. Sign in at [Meta for Developers](https://developers.facebook.com/apps/) as an app administrator. Open the app belonging to the business portfolio. The Instagram account must be Business or Creator. The person connecting it needs access to the portfolio that owns the account.
2. Choose **Use cases → Manage messaging & content on Instagram → Customize → API setup with Unified login**. If missing, check business portfolio ownership and Facebook Login for Business. An Instagram-compatible configuration works here. A linked Facebook Page is not a prerequisite for Unified Login.
3. Under **Configure your app** choose **Create new configuration**, or an existing configuration labelled **Instagram Login Compatible**. In the preview choose **Edit permissions**. Confirm `instagram_basic`, `instagram_manage_comments` and `instagram_manage_messages` on the existing configuration. Manual system-user token renewal can use an existing, confirmed `business_management` grant. The basic journey does not require advertising or publishing access. Avoid changing a shared configuration used by other applications. Choose only the Instagram asset where possible. Skip any optional ad account. Cancel if Meta still asks to grant ads permissions.
4. Choose **Use this configuration**. Paste the exact redirect URL and click **Save**. Copy its configuration ID. If you only see a Login URL, the number after `config_id=` is the configuration ID. The configuration controls the permissions. Ownvero Chat supplies no extra scopes.
5. Under **App settings → Basic** find the **Meta app ID** and **App secret → Show**. In the server's `.env.instagram` set `INSTAGRAM_META_APP_ID`, `INSTAGRAM_META_APP_SECRET` and `INSTAGRAM_META_CONFIG_ID`. Use the Meta app credentials for Unified Login. Leave `INSTAGRAM_LOGIN=unified` and `INSTAGRAM_LIVE_SENDS=false`. Never send any secret in chat or put it in source control.
6. Set `PRIVACY_OPERATOR` to the actual business operating the site and `PRIVACY_EMAIL` to a monitored address. Open the supplied privacy notice, have the operator check it against the real data practices and applicable law, and amend it before publication if needed. The privacy route returns 404 until both values are set. The deletion URL opens the request instructions on that page. The operator must handle these requests.
7. Apply the changes. Use the same command after every settings change. A simple container restart does not reload environment values.

```sh
sh deploy/instagram/compose.sh up -d --wait
sh install.sh check
```

8. Open the privacy and deletion URLs in a signed-out browser. In **App settings → Basic** enter the domain, contact email, privacy URL, and **User data deletion → Data deletion instructions URL**. Add the website URL if prompted. Save changes.

## 4. Invite the professional account and subscribe to events

1. In **API setup with Unified login → Generate access tokens**, select **Add account** and invite the professional username as an **Instagram Tester**. The tester uses their own real professional account. Meta's artificial test users are not supported here.
2. In a browser signed into that Instagram account, open **Settings → Website permissions → Apps and websites → Tester Invites**. Accept the invitation and check that the account appears in the Meta app. You can skip manually generating a token. If the portfolio user also needs an app role for Standard Access, use **App roles → Roles → Add people**, choose a tester role and have them accept it. The Ownvero Chat admin invitation is separate.
3. Back in **API setup with Unified login → Configure webhooks**, paste the callback URL. For the verify token, use the locally generated `INSTAGRAM_VERIFY_TOKEN` from the server's private settings. Select **Verify and save**. Subscribe the app to **comments** and **messages**. [Meta requires the dashboard for Instagram app subscriptions](https://developers.facebook.com/docs/graph-api/reference/app/subscriptions/). Ownvero Chat subscribes each account to these core fields when selected. For conversation starters, referral codes, supported advertisements and seen events, also subscribe to `messaging_postbacks`, `messaging_referral` and `messaging_seen` in Meta. After account selection use **Register extended fields** in Ownvero Chat. This requires the corresponding access on the selected app and account.
4. Use the dashboard's **Test** action to check callback reachability. A successful challenge or sample notification does not prove real event delivery. Unrecognised sample account IDs have no workspace and are ignored.
5. **Does it need to be published? Yes for real account notifications.** Meta's [webhook requirements](https://developers.facebook.com/documentation/instagram-platform/webhooks/setup) say the app must be published or Live. Development mode supports configuration and role-based testing. Complete the dashboard's publication checks, then choose **Publish** or switch **App Mode → Live** as offered. Leave Ownvero Chat sending off until the controlled test is approved.

## 5. Create the partner's login and connect

1. On the public Ownvero Chat installation, sign in as the owner. Open **Settings → Team → Invite by link**. Enter the partner's full name and email. Choose **admin** to allow connections and rule setup. Click **Create invitation → Copy link**. Share privately. The invitation works once within 24 hours. Generating another for the same address cancels the earlier one.
2. The partner opens the link in a signed-out browser, enters the invited email, chooses a unique Ownvero Chat password of at least 12 characters and clicks **Accept invitation**. Subsequent visits use **Sign in**. Existing Ownvero Chat users can be added through **Add member**, leaving the initial password blank.
3. Open **Channels → Instagram → Connect → Connect with Meta**. Sign in only on the official Meta-hosted screen. Select the business portfolio and the correct professional Instagram account. Skip ad assets. Review the requested permissions. Turn on **Allow access to messages** if offered. If it is absent and access is off, open Instagram settings and search for **Message controls → Connected tools → Allow access to messages**.
4. Return to Ownvero Chat and select the matching username and ID. The account subscription must succeed. Click **Check access**. Open **Studio routing and Meta permissions** to see account subscriptions and the last grants Meta returned. Some tokens do not support the permissions read. Confirm the actual account in Meta when grants are unavailable. Repeat login and selection for each account. Reconnecting a profile pauses its rules and resets Studio routing. Review them before switching them on again.
5. In **Manage**, select a post or reel comment under **Start when**. Choose from recent posts and reels, enter the numeric media ID, or leave it blank for all posts and reels. Enter `GUIDE`, a brief first message and the public HTTPS guide link if appropriate. Click **Save draft**. The single private reply can contain at most 1,000 bytes including the link.

### Managing rules

- Select **New rule** to add a separate automation. Each account holds up to 50 rules including drafts. **Manage rule** selects the rule to pause, edit or delete. A rule scoped to matching content wins first, then the lowest priority number, then the oldest rule. Only the first match replies.
- Separate alternative phrases with commas. Whole-word matching also matches hashtags. Intent matching checks for a phrase or all its words in any order. Every-event matching also accepts a story mention without text.
- Outside the test filter, use a DM, story reply, story mention or referral trigger to reply within the messaging window. A referral can match message text, referral code or ad ID. Use **Conversation starters** for questions that send postbacks. Verify the actual supported entry points in Meta. A follow alone does not authorise a message.
- For advanced comment flows, review published workflows, then open **Studio routing and Meta permissions → Route unmatched comments to Studio**. This opt-in applies only to new post and reel comments outside the test filter. Existing reply waits take priority on the next eligible user response. Follow up only after the recipient responds.
- For approved Live broadcasts only, confirm the app and account support `live_comments`, subscribe in the dashboard, set `INSTAGRAM_LIVE_COMMENTS_ENTITLED=true`, reload Compose and register the account fields again. The operator flag alone confers no access. The worker checks that the same broadcast still has status `STARTED` through Meta before sending. This installation-wide setting affects subscriptions for every Unified Login account.

## 6. Controlled acceptance test

**Obtain permission before any real send.** Agree the exact link, the second consenting account and permission for a possible public fallback. Leave the optional public reply empty to keep everything private. Configuring it enables both the public acknowledgement after acceptance and a public invitation to message the account if Meta explicitly reports a recipient block.

1. Set `INSTAGRAM_TEST_USERNAME` to the second account's username, without `@`. Set `INSTAGRAM_LIVE_SENDS=true` only after approval. Apply settings with `sh deploy/instagram/compose.sh up -d --wait`. The test filter restricts new comment replies to this username and disables ordinary manual sends. Leave it in place for the pilot.
2. In **Channels → Instagram → Manage**, check the test audience, link and account. Click **Turn on automation**. Wait until the active time appears. Use a fresh comment made after activation.
3. From the second account, comment `GUIDE` once on a real post or reel. Check **Inbox** and **Requests** for exactly one DM containing the link. A new comment has a new ID, so do not submit a second one when testing duplicates.
4. Open **Channels → Instagram → Activity → Refresh**. Check the private reply, Meta ID and timestamp. **Sent** requires a Meta message ID. It confirms acceptance, not arrival. Confirm receipt separately on Instagram. Click **Open chat**, refresh and verify that the same conversation opens.
5. Click **Pause to edit**, restore `INSTAGRAM_LIVE_SENDS=false` and apply the change. Leave wider access disabled until explicitly approved. Clearing the test username on an enabled deployment allows matching comments from any eligible user.

### Check an existing staging account without sending

Run this check from the installation folder on the authorised staging host. Keep the existing database, encrypted account and Meta configuration. **Do not export or paste a token.** Set the agreed test username and leave sending off for the baseline. With one routed account use the command below. For more than one, append `--connection UUID` using **Manage → Studio routing and Meta permissions → Installation check reference**. This is an internal connection reference.

```sh
sh deploy/instagram/compose.sh exec -T api node --import tsx scripts/instagram-acceptance.ts
```

The default report reads the local installation only. Check the worker, HTTPS configuration, matching account route, credential readability, recorded registration and restricted audience. Confirm which fields are actually enabled in the [Meta Webhooks dashboard](https://developers.facebook.com/documentation/instagram-platform/webhooks/setup). A registration record describes the last acknowledged subscription request. It cannot establish current callback delivery.

With approval for read-only provider checks, record the UTC start of the test and run the second command before and after steps 2–5 above. Keep the same test username, account and start time. Sending may remain disabled for both reports. The account must already be connected. This command reads assigned assets, attempts a permissions read, and can compare one recent signed comment and its private reply against Graph. It never initiates a login, posts a message, renews credentials or changes a database record.

```sh
pilot_start=$(date -u +%Y-%m-%dT%H:%M:%SZ)
sh deploy/instagram/compose.sh exec -T api node --import tsx scripts/instagram-acceptance.ts --since "$pilot_start" --read-meta
```

Repeat **only the second line** with the same start time after the pilot. Without `--since` the window is 30 minutes. The maximum window is seven days. The output contains no account identifiers, usernames, message text, links, raw events, request signatures or credentials. Record the build revision, UTC times and tester consent reference separately in a restricted internal record.

| Evidence | Interpretation |
| --- | --- |
| `pilot.signedComments` equals 1, `processed` is true | One designated tester's new signed post or reel comment entered the current account and the worker completed ingestion. Older records without callback provenance are excluded. Multiple comments require a narrower interval. |
| `outboundMessages` equals 1, `privateReservation` and `acceptanceRecorded` are true | One local reservation corresponds to one recorded provider acceptance. Check that uncertain attempts and unexpected public attempts are zero. This cannot prove that Meta retried the webhook. Record provider retry evidence separately if available. |
| `remote` values show `matches` | Independent Graph reads matched the business and account assignment, required scopes where available, comment ID and time, and reply ID, sender, recipient, text and send time. Message detail access may cover only the latest 20 messages. |
| `unavailable`, `mismatch` or `not requested` | Leave the relevant gate open. If the token cannot enumerate grants, verify them in Meta. Do not repeat a send or disclose the raw error to obtain a passing report. |
| `readReceiptRecorded` | A corresponding seen receipt was recorded. Ask the tester to confirm receipt, link and exact count independently. |

A zero exit status means a report was produced. Its observations require review. Synthetic callbacks and fixture tests cannot establish live acceptance. Confirm the real provider event source and the tester's result before recording any live evidence.

**Disconnect** erases this installation's credential, callback route and pending events. To revoke the underlying grant as well, review the business integration in Meta and remove access there with portfolio-owner approval. Removing the integration can affect other assets shared under the same business token.

## 7. Before other businesses connect

Ownvero Chat reports that its Instagram permissions are already approved. Verify the selected configuration, account assignment, current grants and webhook subscriptions against the existing app. The following instructions apply only to a separate app or a missing permission. Standard Access supports accounts with the appropriate app roles. For users outside those roles, connect the app to a verified business, publish the app and request Advanced Access for each required permission. In **App settings → Basic → Verification** select **Start Verification** or follow the business portfolio's **Security Center** prompt. Complete Meta's legal name, address, contact and document checks. In **API setup with Unified login → Complete App Review → Go to app review**, request the three permissions above. Provide a working reviewer login, accessible test account, screen recording and written steps showing login, comments, private replies, Inbox, privacy, deletion and disconnect. Follow any Data Use Checkup or access verification requests in the dashboard. Verify existing grants individually. Meta decides approval.

## 8. Troubleshooting and operations

- **No notifications** — Confirm Live mode, the real public URL, both app fields, the per-account subscription and connected account ID. Check **Last webhook event** and **Settings → Delivery & jobs**. No proxy login screen should protect the webhook. Do not log full query strings, request bodies or Authorization headers. Meta verification and OAuth can include sensitive query parameters.
- **No reply** — Check the worker, sending flag, test username, activation time, keyword and permissions. Own comments, echoes and old events are ignored. A comment does not open a 24-hour DM window. A normal DM requires a recent inbound message. Private comment replies expire after seven days. Live replies also require an active broadcast.
- **Temporary or rate-limited** — Keep the queue intact. The worker backs off and pauses the connection for rate limits. Repeated temporary or rate-limit failures eventually stop after five attempts. Confirmed recipient blocks can trigger a configured public fallback. Window, policy and permission errors do not. A missing response after a write leaves the outcome uncertain. Check Instagram manually. Do not resend blindly. For a plain text DM, open **Activity → Verify an uncertain text message**, enter the Meta message ID and choose **Verify with Meta**. A unique local match with the same sender, recipient, text and compatible timestamp must be independently readable from Meta. Older messages can fall outside the provider's readable history. Missing or conflicting evidence leaves the send uncertain. This check never posts or replays anything.
- **Renewal** — Before expiry, select **Refresh token** only when Meta confirms `business_management` on this business integration. This manually requests a 60-day token and verifies the portfolio, account and messaging grants before replacing the encrypted secret. If issuance is uncertain, review it in Meta and reconnect. Do not repeat the request.
- **Expired access** — Choose **Reconnect with Meta**. Revocation and permission failures may require the portfolio administrator. Double-check the username and re-enable only after review.
- **Backups** — Keep a separate secure backup of `.env.instagram` and `MASTER_KEY`. With Bash, GnuPG and a separate high-entropy passphrase file available, use the commands below. Store dumps and checksums off-host, set a retention schedule and perform recovery drills. The backup reads the current unquoted `DB_NAME` in `.env.instagram`. A restore verifies the selected dump and creates a separate database. Use a new name starting with `restore_` for each drill. Keep the original `DB_NAME` during drills. Do not run a second worker against restored live jobs.

```sh
export OWNVERO_INSTAGRAM=1
export OWNVERO_BACKUP_KEY_FILE=/secure/ownvero-backup-key
file=$(bash deploy/backup.sh)
bash deploy/restore.sh "$file" restore_check
```

- **Upgrades** — Back up first. Unzip the next release into a new folder on the same host. Securely copy the original `.env.instagram` there with file permissions 600. Use the same Docker project, database and volume. Stop traffic and pause automations, then run `sh install.sh resume` from the new release folder. Run `sh install.sh check` and confirm sign-in and message history before reopening. Never delete volumes when upgrading. Migration 120 pauses previously inert non-comment rules for explicit operator review.
- **Account deletion** — The operator should verify each request, disconnect accounts as appropriate, erase the relevant contacts and associated records, and handle delivery logs and copies in backups under the published retention policy. Migration 120b makes deletion of a message remove its linked Instagram activity. Check older orphan records and activity without a linked message, such as lookup failures, separately. Record the outcome securely.

## Technical notes and sources

Unified Login uses Facebook Login for Business, the Meta app ID and a business integration system-user token. The adapter uses `graph.facebook.com/v27.0` and `/me/assigned_instagram_accounts`. The selected Instagram ID is used for account calls. Token prefixes do not determine the host. The older Instagram Login adapter uses a different token and host. Do not paste a token into the browser or into a ticket.

The API validates the raw signed bytes before looking up an account. It commits encrypted events and queue jobs together. A worker verifies missing creation times, checks eligibility, reserves the reply before posting and records the result. Successful processing erases the event payload while preserving its deduplication key. The normalised Inbox history, status and queue are in PostgreSQL. Keep disks and backups protected. Credential encryption does not encrypt all message content.

### Local checks

On a disposable PostgreSQL installation with migrations applied, run `node --import tsx --test --test-concurrency=1 test/instagram*.integration.ts test/instagram.test.ts`. With Chromium installed and the local Next.js application running, run `TEST_URL=http://127.0.0.1:3000 node --import tsx --test test/instagram-rules.browser.ts` using its actual port. The tests use a synthetic account, injected API requests and fixture Meta responses. They do not verify live permissions, real deliveries or activation time for a human operator.

To isolate the creator booking regression, run the command below after applying all migrations. The operator steps call the same server actions as the workspace. The only external service in this test is the simulated Graph transport.

```sh
node --import tsx --test --test-name-pattern='Creator journey' test/instagram-rules.integration.ts
```

The fixture signs a reel comment, delivers it twice and expects a single private reply. Only an explicit `BOOK` reply qualifies this contact for the configured consultation. The workflow saves the reply, adds a tag and raises the score. The test exercises a reviewed Sales opportunity and two concurrent booking submissions with the same request ID. The contact record must show exactly one appointment with matching calendar evidence and the Instagram acquisition source. Analytics must attribute it to the originating reel without counting revenue. A later replay must add nothing. Cancellation must remove the conversion.

Consult Meta's [event examples](https://developers.facebook.com/documentation/instagram-platform/webhooks/examples), [Live broadcast reference](https://developers.facebook.com/documentation/instagram-platform/live-api/reference#list-live-broadcasts), [system user token API](https://developers.facebook.com/documentation/facebook-login/facebook-login-for-business#bisu-token-api) and [message history API](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/conversations-api) before live testing.

Official references include [Unified Login setup](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started), [authentication](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/authentication), [business onboarding](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/business-onboarding), [webhook permissions](https://developers.facebook.com/documentation/instagram-platform/webhooks/fields), [private replies](https://developers.facebook.com/documentation/instagram-platform/private-replies), [messaging errors](https://developers.facebook.com/docs/messenger-platform/error-codes/), [App Review](https://developers.facebook.com/documentation/instagram-platform/app-review) and [business verification](https://developers.facebook.com/documentation/development/release/business-verification).
