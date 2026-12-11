# Build status

Baseline on 2026-12-11 was an empty workspace. This is an independent Git project. No destination branch was supplied. Research and the initial comparison were recorded before application code.

Plan and dependency order
1. PostgreSQL migrations, access boundaries, authentication, cryptography, HTTP and process contracts.
2. Verified inbound events, policy-aware dispatch and deterministic, versioned workflow processing.
3. Graph editor, simulation and templates, live inbox and website messaging.
4. CRM, consent, audience selection, campaigns and reporting.
5. Optional intelligence, signed exports and verified ecosystem interfaces.
6. Hardening, installation, tests, backup and release review.

Use a modular Next.js frontend, a separate TypeScript API and PostgreSQL worker. Share typed interfaces, tenant-scoped transactions, append-only audit events and a durable outbox. External sends and AI remain opt-in. Synthetic sample workspaces never contact external recipients. Each module is independently reviewed against the acceptance matrix.

## Integrated development milestone

Destination confirmed after the baseline. The initially empty public repository is kierantrestain/CONVERSATIONAL-AUTOMATION-PLATFORM on its main branch. All twelve sections now share the Next.js console, versioned HTTP API, PostgreSQL tenant and worker. The first local suite passed 53 unit tests, 49 integration tests, and the standalone widget journey. Reference documents in docs/ record specific module limits. Full delivery and infrastructure gates remain under review.
