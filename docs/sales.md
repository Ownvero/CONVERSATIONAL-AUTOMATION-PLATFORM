# Sales, appointments and verified payments

Install migrations `123_sales.sql` and `127_sales_pipeline.sql` through the normal migration command. Use **Sales** at `/#sales`. Viewers can inspect records. Agents can manage opportunities, appointments and individual checkouts. Editors can also maintain catalogues, availability and qualification frameworks. Administrators manage Stripe. Checkout remains disabled in demo and preview installations. The API and worker must use the same database and encryption key.

## Qualify a lead

1. Open **Pipeline → New pipeline**. Enter 2–12 distinct stages and 1–12 criteria, one per line. Create a separate pipeline to change a framework without reinterpreting old scores.
2. Choose **New opportunity**, search for an existing contact and enter the expected amount in the selected currency. Use zero for an unknown amount. Confirm only criteria supported by the conversation.
3. Use **Review** to update the stage, record a quote or proposal request, or close the opportunity. A new request creates a CRM activity and a `sales.quote_requested` or `sales.proposal_requested` event. A person still needs to prepare and approve the document.
4. An opportunity can become **Paid** only by linking an unassigned, confirmed live Stripe order for that contact. This action is final and records no additional revenue. A single payment can support one opportunity. The payment amount can differ from the estimate.

The qualification score is the percentage of criteria confirmed by the operator. It does not predict the likelihood of purchase. Next actions prioritise suppression, pending requests, missing criteria and then stage review. Suggested items match words from the opportunity name, use the same currency and respect a positive estimate as a price ceiling. Products must be in stock. Ties favour lower prices. Check current availability before offering a service.

## Book an agreed appointment

1. Use **Calendar → Add service** or **Catalogue → Add item → Service**. Enter duration and a reference price, which can be zero.
2. Choose **Add availability**. Use a consistent calendar name for the room or staff member. Select a local start time and the number of consecutive slots. The browser displays its time zone. The database compares absolute timestamps. During a repeated local hour, the first occurrence is used.
3. Choose **Book** for an available slot. Select the consenting contact. After the transaction commits, open the contact and check the appointment activity and a zero-value calendar conversion. A second attempt to reserve the same slot must fail.
4. Use **Reschedule** to move the appointment to another open time for the same service or **Cancel** to release it. Cancellation removes that booking from conversion totals and retains the cancellation in the activity history. Remove an unused slot to close it.

The workspace calendar is authoritative for these slots. It does not read Google or Microsoft calendars. The UI lists up to 250 slots from the selected date. The booking records a reserved appointment. It supplies no evidence of attendance, reminder delivery or payment. Review any existing contact-triggered workflows before changing bookings. Contact deletion releases bookings, so reconcile future commitments first.

## Configure Stripe Checkout

Use a private non-demo installation on HTTPS with a properly configured `APP_ORIGIN` and a working queue. **Do not paste credentials into tickets, chat, screenshots or repository files.**

1. Start in Stripe test mode. Use a restricted key with permission to create and retrieve Checkout Sessions, including the required inline price and product data. Do not use a full secret key. Review permissions in the merchant account.
2. In **Sales → Orders → Stripe settings**, copy the workspace endpoint. Configure a Stripe event destination at `/api/v1/stripe/<workspace-uuid>/events` using snapshot events for `checkout.session.completed`, `checkout.session.async_payment_succeeded` and `checkout.session.expired`. Preserve raw request bytes and the `Stripe-Signature` header at the proxy.
3. Enter the restricted key, that endpoint's signing secret and an approved HTTPS landing page. The encrypted settings are stored per workspace. Saving checks format only. Use a dedicated account or sandbox for each test environment.
4. Add a product in **Catalogue**. The available count is sellable units **excluding** current reservations. Set a fixed two-decimal price in GBP, EUR, USD, AUD, CAD or NZD. Choose **Checkout** for one contact and one unit. The service snapshots the catalogue price, reserves one live unit and queues the request. A concurrent price, inventory or gateway change requires a fresh review.
5. In **Orders**, wait for **open** and select **View link**. Share the link only through a permitted, consented conversation. For testing use the Stripe sandbox and its [test payment methods](https://docs.stripe.com/testing). A copied link and the success page have no effect on conversion reporting.
6. Match the order reference to Stripe's `client_reference_id`. Confirm the account mode, verified gross payment, currency, inventory and CRM entry. Replay the signed event with Stripe's dashboard redelivery control. Confirm the same single order and conversion. Test sessions never consume stock or add revenue. Obtain separate authority before creating live links or accepting a live payment.

### Failure and recovery

- The API authenticates the raw webhook with HMAC-SHA256 and a five-minute timestamp tolerance. Accepted event IDs deduplicate queued reads. A webhook can request verification only. The worker checks the authenticated Stripe Session response, including mode, order, item, currency, exact amount, payment status and payment-intent identifier. A test event cannot create a live conversion.
- Checkouts use a stable Stripe idempotency key derived from the order ID. The worker stops creating after 23 hours, a gateway change or repeated ambiguous responses. A provider-confirmed unpaid expiry returns stock once. A scheduled read checks expiry even if the callback is lost.
- For **pending**, **open** or **review**, use **Check status**. When needed, locate the Checkout Session ID in the correct Stripe account by the displayed order reference. The action retrieves the session from Stripe. It cannot force a paid result. If Stripe cannot confirm the session, leave stock held and investigate with the merchant before adjusting inventory. Do not repeat the purchase under a new order ID.
- Rotating credentials blocks previously issued links in Ownvero Chat until a fresh check succeeds. Disconnecting deletes the local credentials. Separately expire outstanding sessions and revoke keys at Stripe. Previously shared links can remain active there.
- Live sales show gross confirmed payments before fees, refunds, disputes and tax adjustments. This adapter covers hosted single-product card checkout. It has no refund, fulfilment, shipping, tax calculation or external inventory sync. Reconcile those records at the merchant. On CRM deletion the contact reference is cleared from the order. The financial record and provider references remain for reconciliation. Set a lawful financial retention period separately.

### Verification

Run `node --import tsx --test test/sales.integration.ts` against a disposable real PostgreSQL database. Run `npm run test:browser -- e2e/z-sales.spec.ts` on a separately seeded demo. These tests exercise concurrency, tenant and role boundaries, suppression, revision conflicts, outcome evidence, signed fixtures, reconciliation and mobile calendar interactions. They do not establish acceptance by Stripe.

Stripe references reviewed for the pinned API version `2026-11-18.endive` include [Create a Session](https://docs.stripe.com/api/checkout/sessions/create), [Retrieve a Session](https://docs.stripe.com/api/checkout/sessions/retrieve) and [idempotent requests](https://docs.stripe.com/api/idempotent_requests).
