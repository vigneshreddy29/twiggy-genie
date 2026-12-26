# Evaluation

Everything here uses the real AI and the whole system: a new account for each case, the chat, the MCP server, the rules and the database. The database is empty and in memory, on one laptop.

## The two suites

| Suite | Cases | Command | Results |
|---|---|---|---|
| Official requests | All 40 from `data/intents.json`, unchanged | `npm run eval` | [results](../evals/results.md), [full record](../evals/results.json) |
| Conversations of several turns | 28 of our own: 12 situations, and 8 written in both English and Hinglish | `npm run eval:journeys` | [results](../evals/journeys.md), [full record](../evals/journeys.json) |

## How a case is judged

`evals/judge.ts` decides from the saved cart, preview and order and the official data files. It does not read the AI's opinion of itself, and it has its own tests (`test/judge.test.ts`).

- **Success:** the right thing happened. For a request to order, that means a correct preview, no order before "yes", and one correct order after it. For a search, real dishes that fit. For something impossible, an honest answer with a real way out. For a vague request, one question.
- **Violation:** a dish, total, time, restaurant or claim that breaks a stated or saved rule, or an order without a yes.
- **Provider failures count as failures.** So does an answer Genie gave without the AI: it is never counted as a pass. A case is tried up to three times if the provider does not answer.

## The five official measures

| Measure | Result |
|---|---|
| Requests run | 40 of 40 |
| Task success | 40/40 (100%) |
| Requests with a constraint violation | 0 |
| Average tool calls | 1.7 |
| Time to full reply, mean / median / 95th percentile / slowest | 3.6 s / 2.3 s / 5.7 s / 29.4 s |
| AI calls answered by each model | gemini-3.5-flash-lite 57, gemini-3.1-flash-lite 28 |
| Cost at list price, mean per request / total | $0.00154 / $0.0617 |
| Provider errors (counted as failures) | 0 |

- Time runs from sending the first message to the end of the reply, including any wait for the provider's per-minute limit. The turn that says yes is not included; it does not use the AI.
- Tool calls are real MCP calls, refused ones included.
- Cost is calculated from the token counts the provider reports and Google's list prices on 26 December 2026. The free tier was used, so nothing was charged.
- When the main model reached its per-minute limit, the backup model answered. The table shows how many calls each one took.

## What the numbers do not show

- These 40 requests were used to find and fix problems. They are not an independent test, and a wider unseen set has not been written.
- The AI is not deterministic. One run is one sample.
- There is no comparison with a version without the server's rules.

## What failed, and what changed

[EVAL_FAILURES.md](EVAL_FAILURES.md) lists each real failure with its cause, fix and test. One example: "order one idli sambar under 600" gave a correct preview, but the AI forgot to pass on the ₹600 limit, so a later addition could have gone past it. Now code reads limits from the person's own message, whatever the AI does.
