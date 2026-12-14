# Ownvero

## Evaluate privately without signing in

This branch is the 14 December 2026 internal candidate 1.0.0-rc.2. For a local sample with no provider account or user login, install Docker Compose v2, then run the following in a new checkout.

```sh
sh deploy/demo.sh build
sh deploy/demo.sh start
```

If using the offline AMD64 kit, load the supplied images and skip the build. Open **http://localhost:3080** on this computer. Choose **Demo data** to change the sample business. Stop with `sh deploy/demo.sh stop`. The isolated project retains its sample database and keys. Anyone with local access can change this data. Use synthetic information only.

[Testing guide](INTERNAL-TESTING-GUIDE.md) · [Delivery report](FINAL-BUILD-REPORT.md) · [Release status](RELEASE-STATUS.md) · [Feature matrix](FEATURE-COMPLETION-MATRIX.md) · [Competitive matrix](COMPETITIVE-MATRIX.md) · [Provider evidence](PROVIDER-ACCEPTANCE.md)

The installer below sets up a separate protected installation. Instagram app permissions are reported granted. No live provider acceptance is claimed in this build.

## Self-host the Instagram pilot

Download the ZIP and open **[START-HERE.html](START-HERE.html)** after extracting it. Run `sh install.sh` in that folder for an empty, sign-in-only installation. Choose **local** for a private laptop check or **server** for HTTPS with a worker and PostgreSQL. Follow the [Instagram operator guide](docs/instagram-live.md) for Unified Login, one-use invitations, the GUIDE rule, costs and the real-account acceptance test. Sending starts disabled. The browser and database tests used a mocked Meta service. Real delivery is still unverified.

**Upgrading an existing installation?** Read [Upgrades](docs/instagram-live.md#8-troubleshooting-and-operations) first. Back up PostgreSQL and the original private settings, pause automations and use the same Docker project. Run `sh install.sh resume` in the new folder and then `sh install.sh check`. Keep the original encryption key.

![Instagram setup and the local GUIDE walkthrough on an empty installation](docs/instagram-overview.png)

On a new installation, open **Overview → Try a comment**. Choose **Guidebook** to see a non-match or **GUIDE** for a private reply preview. Select **Simulate a blocked DM** to see the fallback. No action in this walkthrough sends a message. Use **View setup** for the Meta configuration and **Invite a teammate** for a separate login.

The older sample walkthroughs and general installation commands below describe separate configurations.

---

Self-hosted conversations and marketing automation for teams and agencies. Collect a lead from a social post, follow up in a permitted channel, route the conversation to an agent and see the result in one workspace.

**Development build · 1.0.0-dev.1** — Available for isolated evaluation. External delivery, provider approvals, several commercial features and native deployment checks are still open. Read the [release report](RELEASE-REPORT.md) before using customer data.

![Ownvero Overview with clearly labeled demo activity, channel mix and recent conversations](docs/overview.png)

## Try two social journeys

### Facebook Page → Messenger → qualified interest

In the sample workspace open **Automations → Facebook comment to lead → Test**. Use `QUOTE` as the trigger text. Start the preview and answer the project question. In **Trace**, check the project field update and tag. Reset and simulate a timeout to see how follow-up stops. To create your own version in an empty workspace, start from **Templates**. A live private reply requires Page permissions and an eligible comment.

### TikTok → signup form → contact

In **Campaigns → Signup forms**, choose an active form or create one. In **Channels → Social lead links**, select TikTok, the form and a campaign name. Create the link. Open it in a private window and submit a fictional name and an `example.test` address. Look up the source in **Contacts** and check the signup count under **Social lead links**. Pause the link when finished. A form records interest and any opt-in request. Verify the address and permission separately.

The same form and QR workflow covers any network that permits external links. Authorized TikTok profiles can also load public video metrics and generate a link for a specific video. TikTok DMs and automatic comment replies remain disabled pending verified partner access and implementation.

![Channels with Facebook Messenger, TikTok, Instagram, WhatsApp, website chat, Telegram, LINE, Viber, YouTube, Bluesky, email and SMS](docs/channels.png)

## Install with Docker Compose

Use a fresh checkout with Docker Engine, BuildKit, recent Compose v2, OpenSSL and a POSIX shell. The default installation starts an empty workspace with local password sign-in. The web port binds to loopback. A reverse proxy and a real HTTPS origin are required for remote users and provider callbacks.

```sh
git clone https://github.com/kierantrestain/CONVERSATIONAL-AUTOMATION-PLATFORM.git
cd CONVERSATIONAL-AUTOMATION-PLATFORM
sh deploy/init.sh owner@example.org http://localhost:3000
docker compose config -q
docker compose build migrate
docker compose up -d --no-build --wait
docker compose ps -a
curl --fail http://127.0.0.1:3000/api/v1/health
```

Use the email you specified and the generated `ADMIN_PASSWORD` in the private `.env` file at [localhost](http://localhost:3000). Change the initial password and protect both the file and its backups. The one-shot migrator should exit with status 0. The other four services should be healthy and the health response should include `"worker":true`.

**For the sample workspace**, use a separate checkout, unused port and separate Compose project. After running the installer and before starting any containers, set `PREVIEW=true` in that checkout's `.env`. Run the Compose commands with `docker compose -p ownvero-demo-rc2`. Keep `APP_ORIGIN` and `PORT` consistent. The sample workspace signs visitors in automatically with owner access and uses synthetic records. Keep it private and isolated. Never put personal data or real credentials there. Use a fresh database for an empty, authenticated installation.

## Find your way around

| Task | Workspace sections | Guide |
|---|---|---|
| Review activity, channel mix and conversion sources | Overview, Analytics | [Metrics and definitions](API-CAPABILITIES.md#reports) |
| Build, simulate, publish and debug a workflow | Automations, Templates | [Editor](docs/editor.md) · [Runtime](docs/engine.md) |
| Assign work, draft replies, take over and embed website chat | Inbox, Settings | [Team inbox](docs/inbox.md) |
| Qualify leads, review consent, segment and schedule outreach | Contacts, Campaigns | [CRM and campaigns](docs/crm.md) |
| Add FAQs, test retrieval and configure optional models | AI Agents, Knowledge | [AI and knowledge](docs/ai.md) |
| Connect a provider or create a tracked social link | Channels | [Limits and setup](docs/channels.md) |
| Manage keys, signed exports and workspace access | Integrations, Settings | [API contracts](API-CAPABILITIES.md) · [Operations](docs/operations.md) |

Use **Ctrl/⌘ K** to find contacts, conversations and workflows. Use the workspace selector for agency clients. Keep client accounts and permissions separate. Start with deterministic rules and leave external models disabled until your team approves the provider and budget.

## For operators and developers

The web, API and worker processes share PostgreSQL. Website chat, rules, forms, reports and the inbox run without a paid AI service or an Ownvero account. External networks have their own terms, usage charges and approval processes.

* [Operations, security, backups and upgrades](docs/operations.md)
* [Development, architecture and verification](docs/development.md)
* [Source review and licensing observations](docs/RESEARCH.md)
* [Build status](BUILD-STATUS.md) · [Feature comparison](FEATURE-PARITY.md) · [Defects](DEFECTS.md) · [Release decision](RELEASE-REPORT.md)
