# Feature parity and release gates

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
