# Isolated preview workspaces

For the isolated Docker installation follow [the no-login instructions](../INTERNAL-TESTING-GUIDE.md). The source commands below are an alternative for local development.

Use a **dedicated empty development database** on a private machine. Preview sign-in grants sample owner access without a password. Never use this mode for client data or internet-facing installations. Every identity, conversation, consent and offer here is fictional.

Follow [local source setup](development.md#local-source-setup) with a separate preview database and secret key. Keep all provider credentials unset. Supply the database URL for that database before the commands below.

```sh
export PREVIEW=true
npm run migrate
npm run setup
node --import tsx scripts/demo-workspaces.ts
```

Run the API and web app in preview mode, with the same preview database for the API and worker. The optional script leaves the original Forma Studio workspace intact. Repeat it safely after an interruption. Each workspace gets one tenant transaction and a completion marker. Repeating the script preserves edits and does not add copies. Setup refuses to mix operating modes and the optional script refuses live databases or the hosted sample runtime.

Open **Demo data** to switch among the examples. The switch reloads the page. Reload stale tabs instead of submitting changes from them.

| Workspace | Preset | Try this |
| --- | --- | --- |
| Field Notes | Creators | Open the GUIDE follow-up and inspect a brand enquiry. Preview the creator concierge and draft a photo walk invitation. |
| Harbour Clay | Ecommerce | Review the matching mug enquiry and compare the shop assistant’s exact FAQ response with an unknown stock question. |
| Orchard Cycle Works | Services | Inspect a Friday booking request and review the service duration. A preferred time alone does not confirm a booking. |
| Cedar & Co | Agencies | Classify the launch quote, check the budget evidence and review a discovery call campaign. |

Each workspace contains six contacts with conversations, a private team note, three reviewed FAQs and saved replies, one agent with model spending disabled, a segment, a draft email campaign and editable workflows from the matching category. With the Sales migration applied, each has a sample product or service. No real delivery, purchase, booking or verified conversion is created. The data persists in this local preview database. Use a separate clean database and secrets for a live installation.
