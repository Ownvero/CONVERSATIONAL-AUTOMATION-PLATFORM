# Contacts, campaigns and signup forms

## Working with contacts

**Contacts → New contact** creates a profile. The profile email and phone are descriptive. Changing them cannot reroute an existing conversation. To send to a verified address, an administrator opens **Permissions → Link identity**, chooses the connected email or SMS account, and records evidence. Use **Grant** only after recording specific permission for that channel. Other identities originate from their provider's inbound event.

Use **Filters** to combine a tag, lifecycle stage, minimum score, acquisition source, matching custom field, channel, recent inbound window, conversion event or suppression status. Conditions are combined with AND. The recent inbound condition applies to the selected channel. Save the filter under a name to reuse it as a live segment. **Activity** shows recent messages, changes and permission records. **Record conversion** supports an amount, a three-letter currency code and optional attribution to the latest accepted, non-test campaign in the previous 30 days. Attribution uses the recorded message creation time. Demo deliveries count only in their sample workspace.

**Possible duplicates** matches nonempty email or international phone. **Privacy → Merge contacts** also allows explicit cross-channel reconciliation. Compare both profiles, verify ownership and type the secondary name. The primary record keeps its lifecycle stage, score, populated email and phone, source and conflicting field values. Empty email or phone values can be filled from the secondary record. Unique fields, tags, identities, conversations, consent history, form submissions, conversion events, campaign targets and automation history move to the primary contact. The workspace compares the reviewed version of each contact before committing. Unfinished secondary runs and queued integration handoffs for both contacts are cancelled. Existing handoff receipts stay with the primary contact. Pending and uncertain handoffs exclude the contact from inactivity pruning. Either contact's global suppression applies to the result. Merge cannot be undone. Review live campaigns before a merge since previously scheduled identities retain their original targeting.

### Privacy controls

- An agent can globally suppress a person. Inbound opt-outs and email unsubscribe requests also suppress the contact across all linked channels. Only administrators can restore a contact, then separately grant new permission with evidence. A channel revocation blocks that channel address across connected providers.
- Opt-out fingerprints are workspace-qualified SHA-256 digests of normalized channel addresses. The database trigger checks them on identity creation, including after deletion. Treat these as pseudonymous data. Low-entropy addresses may be discoverable by guessing. Global opt-outs on profiles without any linked address cannot leave an address fingerprint.
- **Privacy → Export JSON** includes profile, identities, conversation and message records, notes, attachment metadata, consent and activity history, submissions and conversions. Review internal notes and third-party details before disclosure. Binary attachment data and external service records are separate.
- **Delete contact** requires the name and cascades through associated records. **Review inactive contacts** previews up to 500 IDs older than the chosen inactivity period. Review the downloadable IDs before confirming deletion. The server rejects changes to the previewed batch. Recent activity, open conversations and active runs or campaigns protect a record from this batch operation. Run additional batches as needed. Workspace message retention is separate.
- Backups, event IDs, independently retained systems and copies exported to CSV are outside contact erasure. Apply your retention schedule, recipient verification process and legal review. A checkbox or a CRM entry alone cannot establish compliance with GDPR or PECR.

### File exchange

**Import** accepts UTF-8 CSV with up to 5,000 rows and 5 MB per file. Start with the downloadable header. Use international phone numbers with a leading plus, comma-separated tags and optionally a JSON object in the fields column. Extra columns become custom fields. Existing email or phone matches are skipped by default. Select **Update unique matches** to replace supplied names and stages, combine tags and update matching custom fields. Conflicting or ambiguous matches and repeated rows are skipped. The workspace rechecks the preview fingerprint against the input and the matching contact revisions before saving. Import creates no identities, consent or per-contact automation starts.

- Ownvero Leads named work email and company email populate the profile in that order. Direct business phone or company phone populate the international phone field when valid. Predicted and unconfirmed addresses remain research metadata. Project files require accepted named people or shared companies. Use original columns to preserve approval checks. Exclude raw contact evidence and source arrays from local storage. Check legacy files separately for permission and source quality.
- Ownvero CRM CSV uses email, first_name, last_name, company, phone, position, city, country, website, tags and consent. The export splits the first token of the name from the remaining surname and leaves consent blank. Review the target import mapping, especially multipart surnames. No session-based synchronization is attempted.
- **Export** applies current filters and returns pages of up to 5,000 rows. Changes during export may affect later pages. Spreadsheet formula-like text is escaped for safety. Use per-contact JSON for detailed records.

## Capture and qualify leads

Open **Campaigns → Signup forms → New form**. Set a title, optional introduction, tag, consent request and permitted HTTPS site for embedding. Each optional multiple-choice question stores the selected answer in a distinct custom field. Total points at or above the threshold set the stage to Qualified. Name and email are collected on the last step. Published form definitions stay fixed. Close a form to stop accepting responses.

Choose **Share form** for a public link, PNG QR code, optional iframe and a form ID to use as an automation source filter. A referral code may contain letters, numbers, underscores and hyphens. It becomes the contact source, falling back to the form title. Views count page loads, including reloads. Each completed session creates a separate lead. Consent checkbox wording and requests are recorded for review. Public responses never establish identity ownership. Verify the mailbox and permission before granting marketing access. No automated confirmation email is sent.

Public forms use escaped HTML, restrictive framing and an authenticated encrypted session token valid for an hour. Answers are checked against the server definition and scores are calculated on the server. Repeated submissions of the same completed session are deduplicated while the entry exists. The API's request limits also apply. Use infrastructure-level abuse controls on internet-facing forms.

Use [Social lead links](channels.md#social-lead-links) for a separate URL and QR code per placement. A tracked form uses the saved network and campaign as its source. The same person can submit a form in a different session. Review possible duplicates before merging.

## Broadcasts and sequences

1. Connect an eligible account in **Channels**. Email, SMS, private Telegram and approved static WhatsApp templates are supported. Other channels are excluded from broadcasts.
2. Create a campaign with a named segment or all eligible contacts. Add up to 12 steps. Follow-ups wait at least a minute after the worker observes provider acceptance of the earlier step. Use double braces around first_name, name or a custom field. Missing values render blank.
3. Optionally add B copy. A stable hash assigns each identity to one variant for the complete sequence, with approximately equal assignment probability. A step without B copy uses A for both groups. WhatsApp content is fixed to the approved template.
4. **Preview campaign** shows counts and up to ten matching examples. Search for a specific eligible address. **Test with one contact** runs the entire sequence immediately for that recipient through normal policy checks. This reaches a real recipient on live accounts. Test runs are excluded from conversion attribution.
5. Confirm launch or schedule in local time. The server stores UTC timestamps and snapshots one eligible identity per contact. A changed count requires another preview. At dispatch the worker rechecks consent, suppression, human takeover, connection and template state. The send worker applies channels' limits and the campaign's 1–600 messages per minute ceiling. Throughput can be lower.
6. Open the report for delivery by step, recipient, variant and attributed conversions. Sent means the provider accepted a request. Receipts may later update that state. Reports depend on retained contact and message records. Expired messages lose their earlier outcome. Cancellation stops future work, while a request already sent to a provider can still arrive. Review uncertain outcomes with the provider before retrying. A reconciled message does not restart a completed sequence.

### API map

Authenticated actions use JSON POST under `/api/v1/`. The account role and bearer scope must both allow the action. The deployed key scope allowlist may cover fewer actions than session access. Schema definitions are in `src/shared/crm.ts`. Contact and form events start matching automations without granting access to a messaging identity.

| Minimum role | Actions                                                                                                                                      |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Viewer       | contacts/list, contacts/options, contacts/detail, campaigns/list, campaigns/report, forms/list, forms/link, social/links, social/share                                   |
| Agent        | contacts/add, contacts/update, contacts/convert, contacts/suppress                                                                           |
| Editor       | contacts/segment, contacts/removeSegment, contacts/import, campaigns/preview, campaigns/create, campaigns/cancel, forms/create, forms/toggle, social/create, social/change |
| Admin        | contacts/link, contacts/consent, contacts/restore, contacts/merge, contacts/delete, contacts/retention, contacts/portable, contacts/export   |

Campaign creation accepts mode draft, test or launch and a unique requestId UUID. Launch requires expectedEligible. Test requires identityId. Contact updates require the latest updated_at ISO timestamp. Supply an externalId on a conversion for workspace-level duplicate protection. Duplicate IDs return a conflict. Suppression and consent changes require a source string.

Public GET and POST endpoints are `/api/v1/forms/{workspaceId}/{formId}` and `/api/v1/unsubscribe/{workspaceId}?token=…`. The unsubscribe GET only displays a confirmation. A valid POST records the opt-out. Public tokens depend on the installation encryption key. Protect the key and redact query strings from access logs.

## Verification

Run `node --import tsx --test test/crm.test.ts test/crm.integration.ts` on a migrated test database. The tests use temporary workspace fixtures, Fastify injection and an injected provider response. No external accounts are contacted. Run `npx playwright test e2e/crm.spec.ts` with a seeded demo server for read-only browser journeys.

### Local results

On 11 December 2026, 5 unit tests and 8 PostgreSQL or HTTP integration cases passed. Coverage includes cross-tenant isolation, duplicate handling, permission history, suppression after erasure, retention, CSV mapping and formula escaping, template rejection, cancellation, delayed follow-ups, duplicate worker ticks, conversion attribution, form replay and passive unsubscribe GET requests. Two Chromium journeys also passed against the local production build. They inspected filters and privacy controls, edited an unsaved draft, previewed an A/B variation and generated a referral link with QR code. No test recipient received a message.

Reproduce the larger data test on a migrated development database with `node --import tsx scripts/bench-crm.ts 100000`. The script creates a temporary workspace and rolls back its benchmark rows, including the launch job. Do not run it alongside schema migrations. PostgreSQL may retain dead tuples until vacuum. The benchmark measures server actions directly, excluding browser and transport time.

The local run used PostgreSQL 17.12, Node 24.22.3 and two available CPUs while the application was building. Setup took 10,451 ms for 100,000 contacts and 10,000 linked addresses. The compound segment selected 5,000 contacts. The campaign preview matched 10,000 contacts, of whom 9,000 had recorded permission. Creating that 9,000-recipient snapshot took 1,293 ms in one run. No provider sends were attempted.

| Server operation                        | Median of 5 runs |  Maximum |
| --------------------------------------- | ---------------: | -------: |
| First page plus total                   |          45.0 ms |  83.8 ms |
| Tag, score, channel and recent activity |         128.2 ms | 186.5 ms |
| Substring search for one address        |         814.5 ms | 820.7 ms |
| Eligible audience and preview sample    |         585.2 ms | 775.6 ms |

Earlier cold-planner attempts exposed a slow nested loop, a statement timeout during identity setup and a lock conflict with a concurrent migration. The final run used a suppression index, correlated activity lookups and a transaction-local planner hint for bulk audience queries. The aborted fixture was removed. Measure the workload on the intended infrastructure before setting production capacity targets.
