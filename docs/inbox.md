# Shared inbox and website chat

## Agent guide

Open **Inbox** for the workspace's shared queue. Select **Open**, **Mine** or **Unread**. The queue menu also offers unassigned, human takeover, resolved and all conversations. Apply channel, team, priority and exact label filters together. Search matches contact names, email addresses, phone numbers, identity addresses, labels and retained message text, including notes.

- Opening a thread as an agent marks the visible snapshot read for the team. Use the envelope to mark it unread again. A new inbound message reopens a resolved conversation.
- The details panel shows the contact, score, lifecycle stage, tags, custom fields and consent. Assign a teammate or enter a team name and confirm. Teams and individual assignments can be changed independently. Add conversation labels separately from contact tags. On a narrow screen, open the information button for these controls.
- **Take over** assigns you and pauses automation for the conversation. **Allow automation** lets new messages start automations. Existing paused executions require explicit review and resume in Automations. Resolving a conversation preserves its takeover setting. Sending a manual reply alone leaves automation enabled.
- Switch between **Reply** and **Note**. Each has its own draft. Enter submits and Shift+Enter inserts a line break. Drafts are local to the current open thread. Notes stay in the workspace and appear in agent history. Viewers have read-only access to conversations and notes.
- Use the bookmark to create, edit or insert a shared saved reply. Use **Assist** for a reply draft, summary, sentiment, intent or translation. Choose a compatible agent if configured. The assistant uses recent conversation text and excludes internal notes. Review source links and edit drafts before sending. A handoff needs human review. See [AI settings](ai.md).
- An eligible Instagram or Facebook Page comment offers **Reply privately** for one text reply within seven days. A comment alone never opens the ordinary direct-message window. The WhatsApp template menu lists approved static text for the selected connection when consent is granted. The delivery worker checks eligibility again. Review failed, blocked and uncertain outcomes in the thread and reconcile uncertain outcomes with the provider before retrying.

## Staffing and reports

**Available** toggles your own eligibility for automatic assignment. Administrators configure **Hours and routing** with an IANA time zone, weekdays and one opening interval. The initial schedule is Monday to Friday, 09:00 to 17:00 UTC, with no automatic assignment. Equal times mean a full day. Overnight intervals start on the selected weekday. Holiday exceptions and split shifts require manual schedule changes.

The first matching rule sets team and priority when a new conversation is created from an inbound event. During staffed hours the optional individual assignment picks the available non-viewer with the fewest open cases for that team, or across the workspace for a blank team. Ties use the member identifier. Outside staffed hours and when nobody qualifies, the conversation waits in the queue. Returning agents can claim waiting conversations. Rules leave existing assignments intact.

**Response time** covers the first retained inbound message per conversation in the past 30 days. The duration ends at the creation time of the first human reply that subsequently reached sent, delivered, read or local demo status. Queueing time after submission is excluded. Timing includes off-hours and excludes notes, automation and unanswered threads. The report includes the number started and answered, mean and median by channel. Workspace-level dashboard response metrics may also include automated replies.

## Website installation

1. Expose the web process at the public HTTPS origin configured as `APP_ORIGIN`. Use an exact origin with scheme, host and any nondefault port. Loopback HTTP is supported for development. Use a trusted proxy that clears incoming client address headers and sets `X-Real-IP` before enabling `TRUST_PROXY=1`.
2. In **Settings**, enable website chat. Set a title, greeting, accent color, launcher side and exact permitted website origins. Do not include paths or wildcards. Save and copy the generated script onto each approved page. Both the script and its iframe must be allowed by the host site's content security policy. Allow the launcher to set positioning styles.
3. Reload the site and send a test message. Confirm it appears in the correct inbox, reply and verify delivery in the browser. **Open saved chat** in Settings opens a real first-party chat within the application origin. Test messages there can trigger live automations.
4. To remove the widget, disable it in Settings and remove the embed script. Removing a website from the allowlist blocks subsequent requests for that site.

The loader uses `GET /api/v1/widget/{workspaceId}/loader.js`. A cross-origin iframe requests `/frame` with the host origin as referrer. The API checks the configured origin list and returns a nonce-based CSP with an exact frame ancestor. A referrer stripped by a proxy or browser can prevent loading. Preserve API response headers and avoid adding an incompatible global frame policy. The chat uses its own encrypted 24-hour ticket and a browser-generated random secret scoped to the site and workspace. Sessions use no application cookies. The iframe remembers the secret in local storage for up to 30 days. On HTTPS, a Secure, partitioned cookie scoped to this site and workspace can maintain continuity when the browser blocks third-party local storage. Browsers blocking both mechanisms lose the session on reload. Disclose this storage in your website privacy notice. Reloading after that period or starting a new chat forgets the previous device session. This has no effect on retained agent records.

Website chat is anonymous. The embedding controls limit where a browser can render it. A direct HTTP client can imitate browser headers. Never rely on visitor identity for privileged actions or account recovery. Apply abuse controls at your edge. The chat API limits sends per client address with a burst allowance followed by 20 messages per minute. If proxy forwarding is disabled, clients behind that proxy share the same allowance. Visitors send text up to 3,000 characters and can select reply options. They see the latest 80 public messages and can download agent attachments. The open widget polls every 4.5 seconds. Agents receive SSE invalidations and can page through all retained messages. Visitor file uploads, typing indicators and authenticated customer account binding are unavailable.

## Attachments and retention

An agent can attach one file up to 2 MiB to a message or note. Accepted extensions are JPG, JPEG, PNG, WebP, MP3, MP4, PDF and UTF-8 TXT. Filename and signature checks are basic format checks. Use a malware scanner and safe viewing controls for untrusted files. Provider-specific caption and media restrictions still apply. [Channel adapters](channels.md) document private downloads and remote retention.

Uploads are encrypted with the deployment master key in PostgreSQL. Short-lived bearer download links expire after 15 minutes for the inbox and widget and one hour for an outbound provider. Anyone holding a link can use it until expiration or deletion. Keep query strings out of access logs, analytics and error tracking. Refresh the thread for a new link. The file route forces a download with sniffing disabled.

Optional object storage uses `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` and an optional `S3_ENDPOINT` for path-style compatible storage. Grant private object read, write and delete under the `inbox/` prefix. Use HTTPS. Hourly worker maintenance transfers up to ten encrypted files and removes up to twenty pending objects per workspace per pass. Demo files stay in PostgreSQL. Monitor the backlog, especially after bulk erasure. Keep bucket backups consistent with the database and master key. Do not change the bucket while existing rows refer to it.

Deleting a message cascades to its stored file and invalidates links. Transferred objects are scheduled for removal on maintenance. Before dropping a whole workspace, remove its bucket prefix separately. Periodically reconcile bucket inventory against retained file rows, including interrupted transfers, old object versions and backups under your retention policy. Message text and profile fields need database and backup encryption at rest. Review legal requirements for notice, retention, erasure and opt-out records.

## Developer reference

Authenticated actions use JSON POST under `/api/v1/inbox/`. Session writes require the application's origin and request header. API keys require the corresponding action scope.

| Minimum role | Actions | Input and output |
|---|---|---|
| Viewer | `list`, `thread` | Queue, optional channel, search, team, priority, label and offset return 40 conversations plus counts. Thread takes an id and optional before-message UUID for pages of 60. |
| Viewer | `preferences`, `report` | Agents, routing, saved replies and open status, or response statistics |
| Agent | `update` | Conversation id and changed fields from assigneeId, team, labels, priority, human, status or read. A seen-message id prevents clearing later arrivals. |
| Agent | `send` | Conversation id, client-generated UUID key, body, optional note flag, file with name and base64, or approved templateId or inbound comment message id. Reuse the same key for a retry. |
| Agent | `availability`, `reply`, `delete-reply` | Boolean available, saved reply title and body with optional id, or reply id |
| Admin | `settings`, `widget`, `widget-save` | Update hours and rules, read branding, or save enabled state and branding |

The ingress transaction deduplicates an opaque provider event digest per connection and serializes identity creation. Distinct accounts keep separate identities. A direct message, story reply or mention can advance the inbound timestamp. A comment or referral cannot. Explicit STOP, STOP ALL, unsubscribe, cancel, end, quit, opt out and revoke commands suppress the contact, append consent records and skip automation. The CRM retains opt-out fingerprints across erasure. Treat ambiguous free-text objections manually. An inbound message does not grant marketing consent.

## Local verification

Run `node --import tsx --test test/inbox.test.ts test/inbox.integration.ts test/inbox.browser.ts` with a migrated disposable database and Chromium installed. The browser test intercepts network requests and routes them to the real Fastify API. It covers a cross-origin embed, a visitor message, an agent reply, note exclusion and session continuity. PostgreSQL tests exercise concurrent duplicate events, assignment and queues, late events, opt-out, isolated tenants, manual Instagram and WhatsApp guards, attachment erasure and paged history. One local burst committed 105 inbound events across 25 conversations in 2.16 seconds. This is a functional concurrency check, without a sustained throughput guarantee. The dashboard journey is in `e2e/inbox.spec.ts`.

A separate local S3-compatible service test confirmed encrypted offload, ticketed retrieval, erasure and an absent object after cleanup. Live provider delivery, hosted S3-compatible storage, production reverse proxies and browser-specific third-party storage policies require separate staging verification.
