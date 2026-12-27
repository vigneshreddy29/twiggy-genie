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
| Time to full reply, mean / median / 95th percentile / slowest | 5.6 s / 4.4 s / 16.0 s / 19.3 s |
| AI calls answered by each model | gemini-3.5-flash-lite 61, gemini-3.1-flash-lite 21 |
| Cost at list price, mean per request / total | $0.00150 / $0.0600 |
| Provider errors (counted as failures) | 0 |

- Time runs from sending the first message to the end of the reply, including any wait for the provider's per-minute limit. The turn that says yes is not included; it does not use the AI.
- Tool calls are real MCP calls, refused ones included.
- Cost is calculated from the token counts the provider reports and Google's list prices on 26 December 2026. The free tier was used, so nothing was charged.
- When the main model reached its per-minute limit, the backup model answered. The table shows how many calls each one took.

## The conversations

| Run, 27 December 2026 | Passed |
|---|---|
| One conversation at a time (the published result) | 28 of 28 |
| Three at a time, minutes earlier, same code | 24 of 28 |

In the second row both free AI models refused calls (their per-minute limit) or stalled at the same moment. Three conversations stopped, and a fourth had no twin to be compared with. No rule was broken, but several people chatting at once can meet the same limit.

## Which code was measured

The published runs measured the code that followed commit `a619f13`, with the fixes for breakfast, Hinglish, search limits and the budget note, before it was committed. The commit that contains these results has two later changes:

- **The meal is passed on.** Code gives the search the meal a person names ("nashta") when the AI leaves it out. Without a meal in the message it does nothing. The 6 official requests that name one were run again with the real AI: 6 of 6. Two breakfast questions were also right, in English and in Hinglish.
- **Limits on screen, and a stricter search.** A dish price that a person named is shown even when it equals the total. A total from the AI that is not a plain number is refused, as it was before the fixes. Tested without the AI; the suites were not repeated.

One more change came later the same day, in commit `125d370`. **A price for each dish can be given together with a total**, and code holds the chat to both. It has its own tests and was tried with the real AI in two conversations, one in English and one in Hinglish. The suites were not repeated.

## What the numbers do not show

- These 40 requests were used to find and fix problems. They are not an independent test, and a wider unseen set has not been written.
- The AI is not deterministic. One run is one sample.
- There is no comparison with a version without the server's rules.

## What failed, and what changed

[EVAL_FAILURES.md](EVAL_FAILURES.md) lists each real failure with its cause, fix and test. One example: "order one idli sambar under 600" gave a correct preview, but the AI forgot to pass on the ₹600 limit, so a later addition could have gone past it. Now code reads limits from the person's own message, whatever the AI does.
