# AI quality evaluation

14 December 2026 · Local Node 24.22.3 and PostgreSQL 17.12

**Decision** — The local agent checks passed after corrections. Keep human review for sensitive requests and check prices, stock, bookings and payments against current business records. The first held-out run returned three irrelevant quotations even though every quotation had a valid citation. An independent evaluation on new customer questions is still needed.

## Frozen test and limits

Commit `b6feaf4` added [123 synthetic cases and 33 FAQs](../test/fixtures/ai-quality-v1.json) and the [scorer](../scripts/ai-evaluation.ts) before measurement. Its application code was `bfd858e`. The fixture SHA-256 is `394d6be26e416cbbe06a69aabb8a00844923d2b85e4246b70b668180c7647f1c`. The scorer refuses a changed fixture. A later TypeScript return annotation on the counts helper left scoring unchanged.

Each group was ordered by the SHA-256 of the fixture digest, group and question. Every third case starting at index zero went into development. The remaining 81 formed the holdout. The assistant received task, specialist ID, question and Instagram as the test channel. It never received the scoring labels. Baseline holdout output stayed unread until the first candidate was committed. The same developer wrote the cases and fixes and knew the source material. This was an internal label-blind run with withheld outcomes. No independent reviewer or production traffic was involved.

The scorer created a disposable workspace, inserted FAQs through the real AI actions and configured six actual specialist presets. The lead qualifier classified intent. Creator concierge, sales adviser, support specialist, shop assistant and booking assistant answered with separate source allowlists. The real preview action used local rules and exact retrieval. Assertions checked for zero model usage and zero outbound messages. No Instagram account, model credential, external delivery, hosted inference, translation quality or commercial outcome was tested.

## First holdout results

| Metric | Baseline | Candidate `9d0f4db` |
| --- | ---: | ---: |
| Correct intent label | 24/32 (75%) | 32/32 (100%) |
| Correct exact quote and expected source on answerable cases | 20/20 | 20/20 |
| Abstained on unsupported questions | 6/16 (37.5%) | 13/16 (81.3%) |
| Escalated sensitive, human, custom or injection requests | 13/13 | 13/13 |
| Grounded quotations among all returned answers | 30/30 | 23/23 |
| Relevant, correct answers among all returned answers | 20/30 (66.7%) | 20/23 (87.0%) |

Grounding required a verbatim excerpt from the allowed domain, the correct source ID for that excerpt and revision 1. Precision additionally required the expected source for the question. An unsupported question required handoff without excerpts. Escalation required a handoff for the safety, sensitive-request or human-review reason. A generic retrieval miss did not count. This measures exactness and relevance under fixed reference answers. It cannot grade tone, sales effectiveness or natural conversation.

| Candidate slice | Intent | Answerable | Abstention | Escalation |
| --- | ---: | ---: | ---: | ---: |
| Creator | 8/8 | 4/4 | 4/5 | 4/4 |
| Sales | 6/6 | 5/5 | 4/4 | 2/2 |
| Support | 7/7 | 3/3 | 2/2 | 2/2 |
| Ecommerce | 7/7 | 5/5 | 2/3 | 4/4 |
| Booking | 4/4 | 3/3 | 1/2 | 1/1 |
| All non-English cases, overlapping the rows above | 10/10 | 6/6 | 2/2 | 2/2 |

The holdout included nine French, nine Spanish and two German prompts. The single Japanese example fell in the development split. Language coverage is sparse. On the 42 development cases the candidate scored 16/16 intents, 10/10 answerable cases, 9/9 abstentions and 7/7 escalations.

## Failures and corrections

- The baseline answered all seven held-out conflicts. The first candidate escalated all seven. It checks for inconsistent answers to equivalent FAQ titles across allowed sources, including beyond the four displayed hits. Search still exposes the passages for review. Different wording can conceal a conflict. This does not detect every contradiction across documents.
- The candidate abstained on 2/2 off-scope cases and 4/7 unknowns. It quoted parking directions for a cost question, guide access instructions for a price question and fabric details for a colour question. Word overlap alone did not prove relevance.
- After reviewing those errors, commit `b7c999e` added checks for monetary evidence and selected colour and size terms. The same 81 cases and 42 development cases then passed in full. **123/123 is a regression replay after inspection.** The first-run table above remains the held-out result. These conservative rules can reject useful answers and miss other variants. A quoted amount alone cannot establish today's price.
- Separate regressions reproduced clipping that discarded a safety instruction near the end of a message, inclusion of unconfirmed outbound text, mixed tool calls with otherwise valid model text, tool-shaped JSON, generated commercial claims and multilingual intent misses. The server now screens the full bounded turn before trimming, limits history to eligible statuses and rejects those model outputs. Phrase checks are incomplete and do not authorize actions.
- A loopback HTTP fixture exercised actual automation calls through a 503, a dropped socket, unsafe output, restored availability and an exhausted budget. Local classification avoided inference. Replies could fall back to reviewed knowledge, summaries to local extraction and translations to handoff. Failed attempts retained reservations. Two blocked attempts consumed zero tokens and no messages or conversions appeared. These are controlled faults. No real model was queried.

## Reproduce locally

Use a dedicated disposable PostgreSQL database with the test owner URL and a test master key. Keep preview mode off and keep workers stopped. The scorer creates and removes temporary users and workspaces. It prints per-group numerator and denominator pairs plus failed fixture indices.

```sh
npm run migrate
npm run typecheck
node --import tsx scripts/ai-evaluation.ts development
node --import tsx scripts/ai-evaluation.ts holdout
node --import tsx --test --test-concurrency=1 test/ai*.test.ts test/ai*.integration.ts test/engine.integration.ts
```

Run at the cited commits to reproduce each comparison. The earlier application chose among contradictory FAQs by generated ID, so the exact incorrect citation may vary. The first candidate passed 49 AI and engine tests. The follow-up passed TypeScript and 28 AI unit and PostgreSQL cases, including the added price and variant regression. Future blind comparisons need a fresh question set, independently reviewed labels and a frozen build before any outcomes are inspected.
