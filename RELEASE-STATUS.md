# Release decision · 14 December 2026

**Private evaluation only. Production and commercial release remain blocked.** Branch [dev/ownvero-v1](https://github.com/kierantrestain/CONVERSATIONAL-AUTOMATION-PLATFORM/tree/dev/ownvero-v1) preserves the verified main checkpoint and the additional work on dev/v1-completion. No tag, public deployment, stable release or external provider acceptance was performed.

| Decision | Evidence |
|---|---|
| Local demo without sign-in | Passed. Separate Compose project, local port, sample database, five synthetic workspaces and no provider login. Use the [testing guide](INTERNAL-TESTING-GUIDE.md). |
| Protected self-hosted evaluation | Linux AMD64 only. Loaded the two archived images, disabled pulls, created an empty protected workspace and verified database, API, web and worker. |
| Regression, build and browser checks | Passed with the fixes and reruns documented in the [build report](FINAL-BUILD-REPORT.md). |
| Production Instagram and other providers | Blocked by absence of attached live account evidence and consenting tests. [Acceptance and exceptions](PROVIDER-ACCEPTANCE.md). |
| Broad feature parity | Partial. See the [feature assessment](FEATURE-COMPLETION-MATRIX.md) and [competitor sources](COMPETITIVE-MATRIX.md). No comparative superiority or business uplift is claimed. |
| Long-running operations and redistribution | Open. See [performance](PERFORMANCE-REPORT.md), [security](SECURITY-REPORT.md) and [defects](DEFECTS.md). |

## Rollback

Preserve the last working image by immutable ID, the matching source, environment file, original decryption keys, provider configuration and verified pre-upgrade backup. Never replace an existing installation with the demo. Before migration, inventory active rules. Some legacy Instagram rules require explicit review after the trigger fix. Previously issued recovery links must be replaced. Use the [operator procedure](docs/operations.md#upgrades-rollback-and-uninstall). If cutover fails, stop writers and restore the matching backup into a fresh database alongside the original. Confirm tenant counts, files and decryption, reconcile external effects since the snapshot, select the restored database and restart the previous image. A source checkout alone cannot reverse database changes.

## Exit criteria

Document real delivery with consent and per-provider receipts, settle unsupported entitlement decisions, resolve the functional gaps in the [open register](DEFECTS.md), complete independent security, privacy, accessibility and licence review, and verify native ARM64 and both endurance runs. A commercial launch needs a separate authorisation.
