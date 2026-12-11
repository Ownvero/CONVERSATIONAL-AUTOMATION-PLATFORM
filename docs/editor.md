# Automations and templates

Use **Automations** to create a conversation, test it locally, publish a version and review individual executions. Editors, admins and owners can make changes. Viewers and inbox agents can inspect settings, previews and run history.

## Create a flow

Choose **New automation**. **Start blank** creates a draft with a new-message trigger. Set the channel and narrow the event before publishing. **Quick reply** connects a keyword directly to a message. **Describe it** accepts a prompt such as “When someone comments GUIDE on Instagram, ask about their goal and tag people who reply.” It uses the [AI gateway](ai.md) and can fall back to local rules. Check the generated draft before publishing.

**Templates** has nine starting points. Preview the steps, select **Use template**, then tailor the copy, audience, team names and timing.

| Template | Entry and behavior |
|---|---|
| Comment to DM | Instagram GUIDE comment, one private reply, wait, tag, score, save a content goal and send a short guide |
| Facebook comment to lead | Facebook Page QUOTE comment, one Messenger reply, wait, save project details in `fields.project`, tag as Quote requested and confirm |
| Story to waitlist | Instagram launch story reply, ask a question and record interest after a yes |
| Gift finder | Messenger reply choices, captured budget and two suggestions |
| Return requests | Web chat, order reference, internal note and handoff |
| Client intake | Form receipt, lead scoring and stage update |
| Welcome experiment | Telegram /start message, sticky A/B split and variant tags |
| Appointment requests | WhatsApp request, preferred time and handoff for confirmation |
| Support concierge | Web chat help message, billing question and routing |

A recorded preference or interest tag never grants marketing consent. Appointment requests require the team to confirm availability. Edit the gift suggestions to match your catalog.

## Edit the canvas

1. Select the trigger and choose **Start when**. A new-message trigger with no keyword can match every incoming message. For an Instagram or Facebook Page comment, optionally restrict by post or Instagram reel ID. Only a text reply is available until the person responds.
2. Click the plus under an open output to append a connected step. Alternatively, choose **Add step** and drag a step from the list onto the canvas. Connect the lower dot to the upper dot on the next step. Reconnecting replaces the previous destination of that output.
3. Keyboard and touch users can open **Find a step**, choose a result and set each destination in **Step settings**. The plus beside an empty destination adds a step to that path. Name important steps so search results and execution traces are easy to follow.
4. Add text, attachments, buttons, quick replies, carousels or synced approved WhatsApp text templates as supported by the selected channel. Use **Wait for reply** to capture responses. Its duration sets a deadline. An empty timeout output ends that path.
5. Use the variable picker to insert dynamic content. Set a saved variable to `goal` and reference it with `{{goal}}`. A custom contact field uses a path such as `fields.content_goal`. AI extraction produces structured values such as `{{result.email}}`. Only add a message block when the resulting value is safe to send.
6. Use **Arrange steps** to lay out the graph from top to bottom. Pan by dragging the background. Zoom, fit the whole graph or navigate via the minimap. **Review draft** lists invalid configuration, unreachable blocks, missing branch connections, cycles and unsupported formats. Select an issue to jump to its step.

The editor keeps up to 80 undo snapshots. Consecutive edits to the same field or drag can share one undo action. The local clipboard copies selected steps and their internal connections. The trigger remains unique.

| Input | Action |
|---|---|
| A | Open the palette |
| Ctrl or Command + F | Find a step |
| Shift + drag | Select several steps |
| Ctrl or Command + C, V, D | Copy, paste, duplicate |
| Delete or Backspace | Delete selected connections or steps |
| Ctrl or Command + Z, Shift + Z | Undo, redo |
| Ctrl or Command + S | Save now |
| Escape | Close the panel |

## Test and publish

**Test** uses a local test contact and a trigger message. Add test tags and optional JSON contact properties, for example `{"score":25,"fields":{"city":"York"}}`. Start the preview. Type a response, select a suggested reply or simulate a timeout. **Trace** shows the chosen outputs. Select a top-level step to center it on the canvas. Expand **Variables** to inspect the resulting state.

Preview skips HTTP and AI calls, advances timers immediately and keeps contact edits local. It checks trigger text while assuming the configured channel and source. It cannot verify provider permissions, delivery rules, actual audience membership or external results. Media is described without loading remote assets. Nested previews resolve current published dependencies up to 40 unique flows. A previously published caller may reference older versions. See [Workflow execution](engine.md) for live semantics and limits.

Draft changes save after a short pause. The save queue sends one revision at a time and coalesces further edits. When another session wins a save, choose **Save a copy** before reloading. If a save fails during sidebar navigation, reopen the editor in the same tab to recover the pending changes. Unacknowledged edits are held only in memory and can be lost on reload or browser exit.

**Publish** saves and validates the draft on the server, makes a new immutable version live and resumes runs paused by the workflow. Existing runs retain their original versions. Under **Version history**, inspect an older snapshot and choose **Restore as draft** to edit or republish it. The list pause control acts on the published workflow. **Duplicate** makes a new draft.

## Debug runs

Open **Execution history** from the list or canvas. Filter by status or search by contact, run ID, correlation ID, node or error code. Open a run to see its current variables, ordered trace, time, path and errors. Expand a step to inspect top-level configuration from that run’s version. Nested steps display their own workflow ID and version. The debugger does not retain a variable snapshot after every individual transition. Delivery outcomes are available in the inbox.

The **A/B assignments** report appears when a split has recorded traffic. Counts include replays and are grouped by version and split node. Review up to 100 recent groups. Branch counts alone cannot establish a conversion winner. Pause or resume an individual run as needed. Cancellation cannot retract an action already sent. Replaying a terminal run can repeat messages, contact edits and other effects.

## Verification

Run `node --import tsx --test test/editor.test.ts test/editor.integration.ts` against a migrated local test database. Ten unit cases cover the gallery, preview behavior, editing operations and revision queue. Two PostgreSQL cases publish all templates in an isolated workspace and exercise draft writes, conflicting edits and recovery. The suite passed locally.

The isolated Chromium check used React, the application styles, real workflow actions and a temporary PostgreSQL workspace. It covered quick replies, local workflow generation, all 16 step inspectors, palette drag and drop, persisted positions, preview replies, timeout, trace, undo, redo, copy, paste, duplicate, delete, validation, autosave, publish, restore and mobile dark mode. A local form event exercised a split and score update through the worker. The debugger showed branch assignments and the run trace. Replay, pause, resume and cancel were exercised on that test run. Axe checks using WCAG 2 A, AA and 2.1 AA tags returned no violations on the gallery, canvas, preview, inspector, list and dark simulator. This check bypassed HTTP authentication and the Next.js shell. The separate Playwright journey in `e2e/editor.spec.ts` uses the complete seeded preview site. No external channel or AI service is required for these checks.
