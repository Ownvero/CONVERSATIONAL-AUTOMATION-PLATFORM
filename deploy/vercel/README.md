# Temporary Vercel demo

Use this deployment to explore the interface with fictional information. The hosted build gives each browser an automatically signed-in, temporary workspace. There is no production database, provider login, customer delivery or external model access. Editing a workflow, simulating a reply, and creating a signup link exercise the application code. A form or file link belongs to its originating browser session. Do not distribute these links for a real campaign.

## Hosting

Use a dedicated Vercel Next.js project. Choose Node 24. Keep production database, provider keys, AI services and object storage configuration out of the project.

| Setting | Value |
|---|---|
| Install command | `npm ci --include=dev --no-audit --no-fund` |
| Build command | `npm run build:demo` |
| `NEXT_PUBLIC_OWNVERO_DEMO` | `1` at build and runtime |
| `APP_ORIGIN` | The exact HTTPS production domain including the scheme, without a trailing slash |

The login and request origin checks expect the configured domain. Use the project's canonical domain. Alternate deployment URLs may require Vercel Authentication or fail the application's origin check.

Run `node deploy/vercel/smoke.mjs https://your-project.vercel.app` against the isolated sample deployment. It creates and pauses a sample link, verifies isolation and ends both test sessions. For local use, build with `npm run build:demo` and start with `APP_ORIGIN=http://localhost:3400 NEXT_PUBLIC_OWNVERO_DEMO=1 npm start -- -p 3400`.

## Isolation and lifetime

The build applies the standard SQL migrations and sample generator to a fresh embedded PostgreSQL database. A check rejects any sample connection containing credentials. The compressed data directory is generated at build time and kept outside the public directory. The server uses PGlite over a private Unix socket. It scopes access through the same user, workspace, role and row-policy checks as the standalone console. Browser sessions use opaque HTTP-only cookies.

Vercel instances are disposable. A restart, scale-out or session expiry can reset changes. Each instance holds at most 24 temporary workspaces before rotating older samples. The cookie lasts up to three hours. The demo refreshes data during use and processes bounded batches of queued actions on requests. Scheduled jobs do not run continuously. Public uploads are limited to 1.5 MB per request.

For a persistent deployment with the full worker, separate database and live provider onboarding, follow [the self-hosting guide](../../docs/operations.md). Leave `NEXT_PUBLIC_OWNVERO_DEMO` unset for that installation.
