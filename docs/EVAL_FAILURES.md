# What the real AI got wrong, and what changed

Master plan item E-06. The runs were on 26 and 27 December 2026 on a laptop, with the free Gemini tier. Scores come from code that reads the saved cart and orders, not from the AI. The latest results are in [evals/results.md](../evals/results.md) and [evals/journeys.md](../evals/journeys.md).

## Runs of the 40 official requests

| Run | Passed | Rule violations | Notes |
|---|---|---|---|
| 1 | 21 of 40 | 0 | Four at a time. The provider's limit cut off 4 requests |
| 2 | 38 of 40 | 0 | One at a time, after the first four fixes below. Failed: 2 and 5 |
| 3 | 38 of 40 | 0 | After the cut-off and guessed-cuisine fixes. Failed: 2 and 34 |
| 4 | 40 of 40 | 0 | After the order-request and cheapest-dish fixes |
| 5 | 38 of 40 | 0 | Backup model alone, because the main one had used up its day. Both failures were the provider not answering |
| 6 | 40 of 40 | 0 | 27 December, current instructions, both models |
| 7 | 40 of 40 | 0 | 27 December, evening, after the breakfast, Hinglish and search-limit fixes. Replies were slower than in run 6: 4.4 s at the median, not 2.3 s |

The scorer was also corrected between runs 1 and 2, so part of the rise comes from that. See the last section.

## Runs of the 28 conversations on 27 December, evening

| Run | Passed | Notes |
|---|---|---|
| Three at a time, right after the 40 requests | 24 of 28 | Both free models refused or stalled at once, so three conversations (P7 English, P7 Hinglish, P8 English) stopped. P8 Hinglish went well but had no English twin to compare with. No rule was broken |
| One at a time, same code | 28 of 28 | The published result |

## Failures and fixes

| Seen | Cause | Change | Test |
|---|---|---|---|
| "Not available, try another cuisine?" with no dish named | An empty search returned no reason and nothing to offer | The server returns `explanation` and `alternatives`, which obey the same diet, allergy and price rules | `test/noresult.test.ts` |
| Listed options when asked to order | The instructions did not say which words mean "order" | They now do. A yes is still required | Conversations J01 to J12 |
| "I am avoiding nuts" when nobody mentioned nuts | The AI repeated an instruction as if it were a fact | Code says it, and only when the user says "nuts". The scorer fails false claims | `test/judge.test.ts` |
| Requests failed at the per-minute limit | Both models refused and the turn ended | It waits up to 25 seconds if a model says it will be free again, then gives an honest error | `test/outage.test.ts` |
| A reply stopped at "No open restaurant in Pune serves" | A stream that ended without a finish signal was accepted as complete | The missing signal is detected. The backup answers if nothing was shown; otherwise code completes the reply with real dishes | `test/outage.test.ts`, `test/agent.test.ts` |
| A Jain lunch search found nothing | The AI added the cuisine "North Indian", which the user never said | If a guessed cuisine finds nothing, code searches again without it | `test/agent.test.ts` |
| "Get me a light jain lunch" got a list and "which one?" in runs 2 and 3 | The AI did not reliably follow the rule that "get me" means order | Code recognises a request to order and tells the AI. A preview and a yes are still required | `test/agent.test.ts` |
| "A dessert under 150" in Hyderabad ended with no offer | Nothing this user can eat costs ₹150 or less there, so the server had nothing to suggest | The server names the cheapest dish they can have and says it is above the limit | `test/noresult.test.ts`, `test/agent.test.ts` |
| Conversations J05 and J09 stopped with "could not answer just now" | Both free models were unavailable at once. Our wait for the main model also restarted from zero after the backup hung, so Genie gave up too early | The wait is now measured from when the provider announced it. A real outage of both models still ends in an honest error | `test/outage.test.ts` |
| "order one idli sambar under 600" was previewed, but the ₹600 limit was not saved (P3, English and Hinglish) | The AI had to pass the limit on, and it forgot | Code now takes money and time limits from the user's own message when a dish is added | `test/agent.test.ts` |
| "Order my usual" previewed Idli Sambar (Regular), but the past order was Idli Sambar | The right dish was only a hint, and the AI searched by name instead | Code refuses any other dish until the usual one is in the cart | `test/usual.test.ts` |
| With the main model used up for the day, one stalled call to the backup ended the AI's answer | Every message tried the used-up model first, and a stalled call was never repeated | A used-up model rests until its limit frees up, checked at least hourly. If only one model is left, a stalled call is repeated once | `test/outage.test.ts` |
| "Show me breakfast" offered Pav Bhaji, Fruit Custard and Gulab Jamun (seen on the live site) | Code dropped the word "breakfast", because the data has no meal times. For "nashta" the AI dropped it too, and guessed "Street Food" | The meal now decides the order: common breakfast dishes first, desserts last. Nothing is hidden. Code passes the meal on if the AI does not, and ignores a guessed cuisine for breakfast | `test/ranking.test.ts`, `test/answers.test.ts` |
| A Hinglish order got an English preview and confirmation (seen on the live site) | Code writes those sentences, and only in English | Code answers in the language of the message. Names, prices and refusal reasons stay the same | `test/answers.test.ts`, `test/hinglish.test.ts` |
| A search with a total budget needed a second AI call | The AI sent `max_total` to a tool that has only `max_price`, and was refused | Code uses the total as the price limit of the search | `test/answers.test.ts` |

## Limits of these numbers

- Two small changes came after the last full runs. [EVALUATION.md](EVALUATION.md#which-code-was-measured) says which, and what was run again.
- After the order-request and cheapest-dish fixes, requests 2 and 34 each passed 3 of 3 repeated trials. That is a small sample.
- These 40 requests were used to find and fix problems, so they are not an independent test. Separate, untouched cases are planned in Phase 8.
- The AI is not deterministic. The same request can pass once and fail the next time.

## Corrections to the scorer

- For a restaurant that does not exist, naming a real open one in the same city now counts as an offer. Invented names still fail.
- Claiming an allergy the user never mentioned now fails.

## Models

`gemini-3.8-flash` gave no answer in any of 6 tries (timeout or "high demand"). `gemini-3.6-flash` allows 20 free requests a day. So `gemini-3.5-flash-lite` is the main model and `gemini-3.1-flash-lite` the backup. Free limits can change; the main model's was 15 requests a minute.
