# Release decision · 1.0.0-rc.2

14 December 2026 · [Development branch](https://github.com/kierantrestain/CONVERSATIONAL-AUTOMATION-PLATFORM/tree/dev/ownvero-v1-rc2) · **Private synthetic evaluation only**

| Gate | Result | Decision |
| --- | --- | --- |
| ENGINEERING VERIFIED | VERIFIED for the listed local checks | Production build, 28 migrations, unit and integration tests, three browsers, Linux AMD64 Compose, local alerts and the crash and restore drill passed. This scope excludes independent approval, live provider behaviour and sustained production capacity. |
| READY FOR INTERNAL TESTING | VERIFIED for the isolated demo and blank protected installation | Start with [the internal guide](INTERNAL-TESTING-GUIDE.md). Use synthetic data only. Founder acceptance is outstanding. The full live internal programme remains blocked. |
| LIVE INSTAGRAM ACCEPTED | BLOCKED | Existing permissions are acknowledged. No authorised connected staging target and consenting test pair were available together. No sign-in or external delivery occurred. [Evidence still required](PROVIDER-ACCEPTANCE.md). |
| OTHER PROVIDER ACCEPTANCE | PARTIAL | Website chat passed local cross-origin tests. External credentials, real callbacks and receipts remain unverified. Unsupported actions remain gated. |
| COMMERCIAL RELEASE APPROVED | BLOCKED | No founder, independent security, legal or commercial authorisation. See the [licence register](LICENCE-REGISTER.md), [security report](SECURITY-REPORT.md) and [open issues](DEFECTS.md). |

## Limits and next decisions

The [acceptance matrix](INTERNAL-ACCEPTANCE-MATRIX.md) covers remaining product, deployment and external dependencies. A disk-backed scale test failed under contention and passed on a separate quiet repeat. The longest reported RC2 run lasted ten minutes. Native ARM64, Docker Desktop on macOS and Windows, manual assistive technology testing and longer runs remain open. Use [the performance report](PERFORMANCE-REPORT.md) before setting any operational target. The [competitor comparison](COMPETITIVE-MATRIX.md) cannot establish market leadership.

## Recovery

Keep the pre-upgrade source, image IDs, private configuration, encryption keys, bucket snapshot and verified database backup together under separate access controls. Stop writers and reconcile queued effects before changing versions. Restore to a fresh database with matching application and key versions, verify access and worker state, then cut over. Avoid running an older application against the upgraded schema. The original [RC1 branch point](https://github.com/kierantrestain/CONVERSATIONAL-AUTOMATION-PLATFORM/tree/bfd858e76907551977e5ab4b955b1655275ce0c7) remains available. Read [the operator guide](docs/operations.md) before rollback. No protected merge, stable release or public deployment has been performed.
