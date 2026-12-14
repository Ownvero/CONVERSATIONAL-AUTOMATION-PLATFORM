# Provider acceptance · 14 December 2026

**No third-party provider passed live acceptance in this run.** The operator reports full Instagram permissions and requested work without signing in. The available checkout and runtime had no usable preconnected account, authorised token set, live callback endpoint and consenting test identities together. No new sign-in, consent prompt, public deployment, external message, partner write, charge or real customer booking took place. General Meta approval is not the identified blocker.

## Instagram evidence

| Check | Result | Limit |
|---|---|---|
| Unified Login, multiple accounts, routing, scope discovery, renewal, revocation | Local tests of state, Graph responses, refresh failures, key changes and tenant binding | Actual app configuration, returned scopes, token lifecycle and account subscriptions remain unobserved. An unavailable permission list remains unknown. |
| Post or reel rule | Chromium at 390 px, real API actions and PostgreSQL, fixture media list. First activation took 6.948 s including navigation, discarding an edit and an axe scan. A second rule was activated, paused and deleted independently. | One automated run on a prepared session. The 60-second target for a first-time human and a live account remains unmeasured. |
| Comment through CRM | HMAC-signed synthetic reel comment, duplicate callbacks, private reply, BOOK response, saved answer, qualification score, reviewed opportunity, reservation and CRM conversion. Replays left one booking. Cancellation removed its confirmation. | Local transport, an operator action in Sales and the native calendar. No external appointment or revenue. |
| DM, story, mention, referral, public response, starters and rich messages | Local rule selection, adapter and delivery tests. Account and media filters, duplicate protection, timeouts, takeover and consent checks apply. | No confirmation of real subscription coverage, regional availability, ordering or receipt delivery. |
| Live comments | Requires explicit installation entitlement, the relevant subscription and an active broadcast check. | No eligible live event observed. |
| Follow to DM | Disabled. No supported partner event contract was available to implement or verify. | A general Instagram grant does not independently describe this partner event. No polling or inferred followers. |

Evidence lives in [Instagram integration](test/instagram.integration.ts), [rule and creator regressions](test/instagram-rules.integration.ts), [browser scenario](test/instagram-rules.browser.ts), [routing](test/channel-routing.integration.ts), [registry](test/v1-channels.integration.ts) and [funnel checks](test/funnel.integration.ts).

## Remaining channels and integrations

| Service | Exercised locally | Still required |
|---|---|---|
| Messenger and Pages | Page comments, private reply, postback and ad referrals, message window, opt-out and follow-up | Page token, approved Page fields, scoped ID continuity, delivery and receipt evidence |
| WhatsApp Cloud | Single number Embedded Signup, WABA ownership, registration, partner removal, status and template checks, positional text variables, interactive payloads and ad entry | Authorised Tech Provider setup, real popup, number registration, live template approval and delivery. No coexistence or multi-WABA flow. |
| TikTok | Login Kit discovery, attribution and separate eligibility checks on the conditional business route | Partner provisioning, verified contract and permitted region. There is no validated grant bootstrap in this build. Leave messaging off. |
| Telegram, LINE and Viber | Private bot and account webhook checks, applicable media, text or reply formats, opt-outs and revocation | Individual eligible accounts and callback tests. Group chats and universal delivery receipts are outside coverage. |
| Resend and Twilio | Signed inbound callbacks, SMS or email construction, attachments, suppression, status callbacks and idempotency where available | Verified sending domains or numbers, receiving configuration, registration, deliverability and provider-specific receipts |
| Website chat | Local cross-origin visitor and shared inbox, ticket, isolation, attachment and erasure checks passed | External origin, TLS, proxy and optional object store test |
| Stripe | Local signed webhook, server readback, reservation, retry, duplicate and amount or mode checks | Controlled merchant acceptance and live reconciliation. No claim of live sales. |
| AI, calendar, storage and six Ownvero counterparts | Rules, local index, loopback model contract, native booking, local encrypted files and [scoped adapter fixtures](docs/ownvero-exchange.md) | Real model evaluations, external object store and authorised counterpart tenants. Third-party calendar sync is absent. |

## Live acceptance record to collect separately

Use the [restricted Instagram procedure](docs/instagram-live.md#6-controlled-acceptance-test) only in a separately authorised environment. Start with disabled sends. Verify the account and subscription, token expiry, test audience restriction and consent. Use an approved disposable post and consenting recipients. Verify the signed callback, a non-match, one eligible private reply, a duplicate, a user-initiated follow-up, takeover, opt-out, closed-window refusal and a booking with cancellation. Capture renewal and revocation on a dedicated test grant. Reconcile timeouts before retrying. Restore the original safe state.

Record UTC timestamps, build digest, pseudonymous account and event references, scope names, message state transitions, provider receipts, observed recipient outcome, CRM evidence and cleanup result. Keep consent records and identifiers in restricted storage. Omit tokens, app secrets, login codes, message contents and raw webhook bodies. Treat a submitted request, provider acceptance and recipient delivery as three different facts.
