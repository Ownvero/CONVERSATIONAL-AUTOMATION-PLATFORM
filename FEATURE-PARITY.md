# Feature parity and release gates

## 12 December 2026 · operator experience

| Workflow | Included in the self-hosted build | Limit |
| --- | --- | --- |
| Instagram setup | Configuration checklist, connection shortcut, local GUIDE walkthrough and blocked-DM example | A preview never sends a message or establishes provider approval. |
| Inbox | Read state, per-conversation drafts, saved request IDs for unchanged retries and message search | Text drafts last up to 12 hours in the same tab when browser storage is available. Attachments are excluded. |
| Team editing | Conflict detection, reload and save-a-copy options for workflows, stale rule protection and workspace mismatch handling | Review conflicts before publishing. |
| Delivery operations | Worker heartbeat, delayed queue retries, acceptance counts and uncertain outcome tracking | A Meta acceptance is separate from inbox delivery or reading. |

## Earlier Instagram pilot update

The dedicated Unified Login path supports one active keyword rule per account, a link in the first private reply, optional public acknowledgement, recipient-block fallback, test audience restriction and attempt history. It handles post and reel comments. Live broadcasts are excluded. The live Meta acceptance gate remains open. See the [operator guide](docs/instagram-live.md).

---

Initial comparison before implementation. Source links and licensing are in [Research](docs/RESEARCH.md). Rows specify acceptance criteria, not completed features. Final results follow below.

| Product area | Reference capability or requested extension | Required evidence |
|---|---|---|
| Acquisition | IG private replies, conversation starters, referrals, QR, forms, keywords, follower beta | Signed replay-safe events, authorized recipients, consent trail |
| Messaging | Instagram, Messenger, WhatsApp, TikTok, Telegram, email, SMS, plus owned web chat | Adapter fixtures, provider approvals, real send and receipt |
| Builder | Messages, actions, data capture, conditions, randomizer, delays, start flow, preview, templates | Save, validate, simulate, publish, restore and execute immutable versions |
| Reliability | Self-hosted extension with durable waits, cancellation and replay | PostgreSQL concurrency, fault recovery and duplicate suppression |
| Inbox | Shared live history, assignment, notes, human control and reports | Two sessions, takeover stops automation, attribution |
| Audience | Contact fields, tags, sources, segmentation and consent | Tenant-safe import, exclusion, export and erasure |
| Marketing | Broadcast, sequences, schedules and tests | Preview reflects eligibility and dispatch checks changes |
| AI | Intent, goals, builder assistance, retrieval and controlled agents | Disabled mode, budget, grounded answers, approval boundaries |
| Developer tools | Keys, integration callbacks, Ownvero and transaction systems | Scoped auth, tested contracts, approved counterparties |
| Administration | Customer-owned infrastructure, agency teams, security, accessibility | Deployment, restore, upgrades, browser, load and dual-architecture checks |

## Results on 11 December 2026

The baseline above was committed before implementation. This comparison uses the published capabilities reviewed in [Research](docs/RESEARCH.md) and the requested extensions. It is not a certification by Manychat or the networks. **Local pass** means the specified behavior was checked in this environment. **Partial** identifies a product gap or an unverified part of the requirement. **Provider gate** requires an authorized account, approval or live contract validation. See the [release evidence](RELEASE-REPORT.md), [channel matrix](docs/channels.md#capabilities) and [open items](DEFECTS.md).

| Area | Delivered and locally checked | Status and remaining boundary |
|---|---|---|
| Instagram | DM keywords, post and reel comments, post filter, one private text reply, wait, score and follow-up. Story replies and mentions, postbacks and starters. Signed event fixtures and an engine journey. | Provider gate. Verify real author and reply identity, user response, timing and receipts. Live and new-follower triggers disabled. |
| Facebook | Page feed comments and Messenger messages, postbacks, referrals, interactive messages, receipts, QUOTE template, contact field and tag. Engine and Chromium journeys. | Provider gate. Test Page permissions and the complete public comment to private reply path. No personal profiles or groups. |
| TikTok | Login Kit, scoped identity, refresh and revoke, signed developer events, public video list with counts, per-video link creation and attribution. | Partial and provider gate. Live Login Kit and Display API grants untested. DM, comment automation and native sends unavailable. |
| WhatsApp | Cloud API, inbound and outbound media, reply buttons, window checks, static template submission, status sync, opt-in and send-time approval checks. | Partial and provider gate. No embedded signup, parameterized, authentication or rich template sends. |
| Telegram, LINE, Viber | Private conversations, opt-out checks, buttons or quick replies where supported, Viber receipts and large IDs. | Provider gate. LINE and Viber use a conservative 24-hour limit here. No group conversations. |
| Email and SMS | Signed Resend and Twilio callbacks, email and SMS replies, attachments, delivery state, suppression and unsubscribe. | Provider gate. Verify domains, MX, numbers, registrations, attachments, carrier delivery and bounce handling. |
| Public communities | YouTube top-level video comments and Bluesky original posts, counts and links. Public API filtering tests and a Bluesky public response check. | Partial. Read-only access. No outbound posting, DM or moderation. |
| Other social networks | Source-specific forms and PNG QR codes for 26 network presets and custom names. Leads, current qualification, opt-in requests, pause, duplicate protection and two-session updates. | Local pass for shared links. No native account or inbox access from a link. |
| Website chat | Origin allowlist, branded embed, encrypted visitor ticket, agent attachments, note isolation and private history. | Local pass in Chromium. Visitor uploads, authenticated visitor binding and typing indicators absent. Other browsers need staging. |
| Builder | React Flow canvas, nine templates, palette and inspectors, variables, edits, autosave conflict protection, history, simulator and traces. | Local pass. Simulator skips live side effects. Browser tests cover both social templates. |
| Graph and execution | All 16 block kinds, conditions, splits, timers, reply waits, nested snapshots, CRM, HTTP, AI, assignment, notes, triggers, validation and immutable versions. | Local pass for tested paths. Schedules are one-shot. Conditions and interpolation use bounded expressions. |
| Reliability | Transactional queue, run tickets, takeover, pause, resume, cancellation, replay, retries, dead letters and reconciliation. | Local pass under concurrency, rollback and lease recovery. Operator review for ambiguous provider effects. Long-duration failure testing remains. |
| Inbox and teams | Search, channel filters, paged history, queues, labels, priority, assignment, availability, hours, saved replies, notes, takeover and response times. | Local pass for owned chat and fixtures. External media lifetime and receipts vary. |
| CRM and privacy | Profiles, scoped identities, explicit merges, segmentation, timeline, imports, exports, consent evidence, suppression fingerprints, erasure, inactivity and retention. | Local pass for listed paths. Verification of identity, rights requests and upstream deletion require operator procedures. |
| Campaigns | Broadcasts and sequences for email, SMS, private Telegram and approved WhatsApp templates. Eligibility, snapshot, throttling, A/B copy, schedule, test, cancellation and reports. | Local pass with fixtures. Live approval and delivery gates remain. Reports use retained records and a 30-day attribution rule. |
| Conversion and funnel reporting | Activity trends, sources, campaign target and delivery reports, conversions, split counts and social visits to signups to qualification. | Partial. No general multi-touch attribution or arbitrary funnel designer. |
| AI and knowledge | Rules, FAQs, text and PDF review, single-page ingestion, lexical and optional vector retrieval, restricted agents, escalation, draft generation, extraction and budgets. | Partial and provider gate. Provider fixture tests and local HTTP stub. No live inference or autonomous sensitive tools. Vector ranking uses local trigram hashes. |
| Commercial workflows | Lead assignment, gift suggestions, booking requests, curated product, calendar and payment links. | Partial. External pages handle completion. No synchronized product inventory, calendar availability, reservations or checkout creation. |
| Ownvero | Scoped keys, signed outbox, OVELIO contact journey and analytics events, CSV exchange, PROSPECTRA import and PACTORA template reader. | Partial and provider gate. No validated two-way OVELIO contact, campaign or opportunity sync, dedicated Business-Core remote adapter or live tenant tests. |
| Agency and access | Workspaces, membership, roles, session switching, tenant transactions, row policies, authorization tests, scoped keys and audit. | Local pass on tested access paths. Independent security review and deployment controls remain. |
| Interface | All 12 requested sections, light and dark themes, desktop and mobile layouts, keyboard workspace search, labeled sample data, real empty and error states. | Local pass for 24 automated screen scans. Manual assistive technology and broader browser checks remain. |
| Hosting | Standalone processes, Docker build, health checks, migrations, blank installation, encrypted backup, clone restore and internal upgrade. | Partial. Final Compose verification used read-only runtime mounts. Native dual-architecture installation remains open. |

No per-contact license meter or mandatory hosted AI dependency is built in. Server limits on graph size, uploads, imports, rates and batch sizes protect shared resources. Provider pricing, approval and account restrictions still apply.
