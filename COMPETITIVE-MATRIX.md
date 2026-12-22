# Conversational automation comparison

**Evidence date 14 December 2026.** The comparison uses first-party product, help and pricing pages retrieved for this candidate. Each row links to its evidence. Vendor statements describe advertised capabilities, which can depend on account, country, channel and plan. An unconfirmed feature may exist outside these pages. We did not use paid accounts, send competitor traffic or independently time their products. No revenue, speed or market ranking follows from this review.

## Instagram acquisition and automation

| Product | Entry points and rule targeting | Conversation and handover | Evidence |
| --- | --- | --- | --- |
| Manychat | Specific or any post or Reel, comments and keywords. Follow to DM is a separate eligibility-limited beta. | Automatic link delivery, email and phone capture, inbox assignment and follow-up. | [Comment to DM](https://get.manychat.com/use-case/comment-to-dm), [beta eligibility](https://manychat.com/use-case/follow-to-dm), [Instagram](https://manychat.com/product/instagram), [inbox tiers](https://manychat.com/pricing) |
| Respond.io | DMs, comments, ads, QR codes and chat links. Story interactions can be excluded from opening conversations. | AI qualification, routing, CRM sync, agent and campaign reporting. The page specifies a Business account linked to a Facebook Page. | [Instagram integration and FAQ](https://respond.io/integrations/instagram) |
| Chatfuel | Keyword or any comment on selected posts and Reels, ad comments, Story replies and separate DM automation. | Natural-language setup, public reply plus private link, lead qualification, appointment handling and handover conditions. | [Instagram and FAQ](https://chatfuel.com/instagram) |
| WATI | Global or per-post keyword rules, public reply plus DM, Story replies and reactions. | Lead magnet, promo or chatbot flow, contact in team inbox, sales handoff. | [Instagram automation](https://www.wati.io/instagram-automation/), [team inbox](https://www.wati.io/) |
| SleekFlow | Comment and Story replies, public and private response options, follower welcomes advertised. Eligibility conditions remain unverified. | FAQ and routing through agents, product enquiries and payment links. | [Instagram channel](https://sleekflow.io/channels-integrations/instagram) |
| Chatwoot | Instagram Story replies and mentions, Instagram Business Login documentation. Post-level comment-to-DM parity unconfirmed. | Rules for routing, assignment, labels and notification. Support AI and help centre. | [Channels and support](https://www.chatwoot.com/), [rules](https://www.chatwoot.com/features/automations), [setup](https://developers.chatwoot.com/self-hosted) |
| Ownvero Chat candidate | Account-specific and media-specific comment rules, DM keywords, ad referrals and Story events. Live support depends on enabled entitlements. A new-follower trigger needs separate evidence. | Guided setup, rule priority, lead delivery, inbox takeover, workflow waits, attribution and operator review. Production receipt and recipient delivery need a controlled account test. | [Rules](src/server/instagram.ts), [event handling](src/server/channels.events.ts), [local regressions](test/instagram.integration.ts), [operator checks](docs/instagram-live.md) |

## Team workflow, deployment and costs

| Product | Workflow and team features | Cost or deployment dimensions to compare |
| --- | --- | --- |
| [Manychat](https://manychat.com/pricing) | Builder, 60+ advertised ready-made templates, inbox labels, seat-based assignment, AI and broadcasts on selected tiers. | Active contacts, seats, channel and trigger limits vary by plan. A template count alone says little about verified provider paths. |
| [Respond.io](https://respond.io/pricing) | Team and custom inboxes, workflows, AI agents, broadcasts, HTTP steps and multiple workspaces across tiers. | Monthly active contacts, AI credits, user limits and separate Meta charges. |
| [Chatfuel](https://chatfuel.com/pricing) | Templates, inbox and CRM, AI replies, broadcasts and reminders. | Included usage and AI credits, bot setup usage and WhatsApp template charges. |
| [WATI](https://www.wati.io/pricing/) | AI summaries, multilingual handover, WhatsApp templates, commerce integrations, campaign retries and round-robin routing by plan. | Users, monthly automation triggers, AI credits, integrations and template charges. |
| [SleekFlow](https://sleekflow.io/en-gb/pricing) | Team inbox, flow builder, broadcast campaigns, knowledge agents and ticketing. | UK plan page specifies monthly active contacts, user seats and AI credits. |
| [Chatwoot](https://www.chatwoot.com/pricing) | Automations, macros, webhooks and [integration APIs](https://www.chatwoot.com/features/automations). | Cloud per-agent pricing and [self-hosted Docker installation](https://developers.chatwoot.com/self-hosted). Self-hosting is an existing competitor capability. |
| [Ownvero Chat](README.md) | [Immutable workflows](docs/engine.md), [team inbox](docs/inbox.md), [contact and campaign controls](docs/crm.md), [optional inference](docs/ai.md) and [reviewed handoffs](docs/ownvero-exchange.md). | [Independent deployment](compose.yaml) has no compulsory hosted inference or per-contact billing service. Hosting, storage, messaging providers, optional models and support can still cost money. Commercial terms and release approval are separate decisions. |

## What to compare in a controlled trial

1. Give each tester a connected professional account, a consenting second account, a specific Reel, keyword and approved link. Time from the home screen until the rule is active. Measure first recipient delivery separately. Record retries, wrong-post triggers and duplicate effects. Ownvero Chat's under-60-second setup target still needs a timed usability trial.
2. Test the same person replying, declining consent, asking for a human, returning after the policy window and switching channel. Check whether another agent can take ownership without a second automated response. Verify internal notes never reach recipients.
3. Distinguish a clicked link, an enquiry, an accepted booking and a settled payment. Compare attribution coverage, cancellations, duplicate receipts and reconciliation effort. A synthetic order cannot establish revenue.
4. Compare operating cost at the same contact, conversation, seat, channel and message volumes. Include hosting, delivery fees, AI usage, backups and operator time. Record country, currency, billing period and exact plan. Repeat under matched provider entitlements before assigning a score.

[Engineering references and licences](docs/RESEARCH.md) · [Implementation and acceptance boundaries](API-CAPABILITIES.md)
