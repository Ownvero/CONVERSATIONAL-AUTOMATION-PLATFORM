# Security and privacy regression review

On 14 December 2026 we exercised the local API with Fastify injection, Node 24.22.3 and PostgreSQL 17.12. The database and identities were disposable. Handoff tests substituted a transport that records any unexpected attempt. No provider credentials, live customer data or public endpoint were used.

## Threat model

We tested access by a member of another workspace, a viewer, a scoped API client and an administrator who loses and regains access. We also tested duplicate authenticator submissions, stale tabs, an expired media link, a foreign message reference and reintroduction of a suppressed address after erasure. Trusted components include the host, clock, migration role, database and application key. The relevant boundaries are the authenticated API transaction, tenant row policies, composite foreign keys and the reviewer's authority when queued work resumes.

## Reproductions and controls

Six focused cases failed against `bfd858e`. Commit `607f7dd` addresses them. A seventh case exposed a stale team reset after reappointment, addressed by `71ad9ec`.

| Initial regression                                                              | Current assertion                                                                                                       |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Two simultaneous logins could use the same TOTP step                            | Exactly one session request succeeds and the other returns 401.                                                         |
| Omitting expiry created an undated credential                                   | The default is 90 days. Expired credentials return 401 and out-of-scope actions return 403.                             |
| An administrator's key survived demotion and promotion                          | The old key returns 401. A separate workspace's key remains usable.                                                     |
| A queued handoff could regain approval on reappointment                         | The transport receives zero calls, the pending payload is cleared and the approved schedule is cancelled.               |
| Portable contact data exposed staff notes                                       | Both portable output and key-scoped contact detail retain customer messages and omit notes. Staff detail retains notes. |
| An attachment could reference another tenant's message at the database boundary | The insert fails with foreign key violation 23503. Expired and wrong-workspace tickets return 403.                      |
| A team password reset survived a change in issuer authority                     | The old token returns 403 and a newly issued token succeeds.                                                            |

Two additional cases verify concurrent recovery-code replacement and workspace isolation for exports. Exactly one replacement succeeds and its ten codes match the active digests. Foreign contact identifiers return 404, stale workspace headers return 409, and cross-origin or viewer exports return 403. Exported CSV includes the local contact only. The attachment case also verifies that erasure removes access to stored bytes and that recreating the same email address preserves revoked consent. The tenant's suppression fingerprint intentionally survives erasure.

TOTP sign-in and recovery-code rotation have distinct monotonic counters, each with a one-step clock tolerance. Enrollment and MFA disable use separate checks. Disabling MFA revokes other sessions. Approved recurring schedules carry the original reviewer. With `e1997a2`, both handoff dispatch and campaign processing yield to a membership row locked for change. PostgreSQL returns 55P03 before an external action, which the existing worker handles as a transient retry.

## Reproduce locally

Use a fresh, dedicated PostgreSQL test database with the repository's migration privileges, installed dependencies and a test-only master key. Configure `DATABASE_URL` for the loopback server and set `SECURITY_TEST_DATABASE` to the exact database name. Use a local application origin and leave preview mode disabled. The following example assumes the database is named `ownvero_security_test`.

```sh
export SECURITY_TEST_DATABASE=ownvero_security_test
export PREVIEW=false
npm run migrate
npm run typecheck
node --import tsx --test test/security-review.integration.ts
SECURITY_TEST_DATABASE=ownvero_security_test node scripts/check-security-mutations.mjs
```

The mutation runner requires an explicit matching database name and a loopback PostgreSQL URL without query parameters. It copies the necessary modules and tests into a temporary directory under `test-results`, generates a new test key for each process and starts no server. The source checkout and database schema stay unchanged. The runner checks nine passing cases first. Each temporary source change must then fail exactly one named assertion. A changed source marker, unrelated failure or surviving mutation fails the runner. It removes its temporary copy on exit.

The 12 changes cover login step reuse, recovery-code rotation, reset issuer authority, credential lifetime, role-triggered key revocation, handoff cancellation, campaign cancellation, note filtering, ticket expiry, ticket workspace binding, workspace context and export permissions. The mutation results measure the sensitivity of these particular assertions.

## Upgrade and verification

Back up the database and key material securely before migration. Apply migrations with the API and workers stopped. Restart all components together. For rollback restore a matching pre-upgrade backup and application version in isolation. Reconcile any intervening revocations and opt-outs before resuming delivery.

- `134_access_lifecycle.sql` gives existing undated keys 90 days from migration. Explicit expiry dates are unchanged. Keys without a current owner or administrator membership are removed. The migration validates workspace ownership of existing media and receipts. If validation fails, investigate the affected records before retrying. It also propagates approval from recurring schedules to active children and cancels approved schedules with no eligible reviewer.
- `134b_role_changes.sql` invalidates outstanding member-issued password resets because earlier role history is unavailable. Reissue these links after upgrade. Operator-issued recovery is preserved. New team resets depend on both the issuer and target retaining their membership and role.
- Change membership through the application. Role changes revoke that workspace's API keys, cancel queued handoffs and stop applicable approved campaign work. Review these effects before changing access. Completed or in-flight external operations cannot be recalled.

The broader local run passed 73 of 73 tests at `71ad9ec`. After the contention change, 21 of 21 tests passed across the security review, handoffs and CRM campaign files. TypeScript checking passed. The isolated mutation run passed the nine-case baseline and detected all 12 expected changes.

```bash
node --import tsx --test --test-concurrency=1 test/{security-review,v1-security,crm,v1-crm-campaigns,recovery,handoffs,rotation,sales,core,inbox,v1-inbox,demo-presets,workspace,platform}.integration.ts test/{policy,v1-security,crm,inbox}.test.ts
node --import tsx --test test/security-review.integration.ts test/handoffs.integration.ts test/v1-crm-campaigns.integration.ts
```

This review does not establish historical access, historical disclosure, network ingress protection, provider acceptance, remote storage deletion, backup expiry or complete tenant coverage. An independent security assessment remains outstanding.
