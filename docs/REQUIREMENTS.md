# Requirements and evidence

The official brief gives its mandatory items ids M1 to M6, so those are used here. Wording is shortened; the brief is the authority. Task ids such as A-01 come from the implementation master plan.

States: NOT STARTED, IMPLEMENTED, LOCALLY VERIFIED, LIVE VERIFIED, BLOCKED. Nothing is LIVE VERIFIED until a fresh account has used it on the deployed site.

| Official id | Requirement (shortened) | Marks | Tasks | Code | Tests | Status |
|---|---|---|---|---|---|---|
| M1 | Accounts and profile: address, diet, allergens, default budget | 10 | A-01 to A-05 | `src/users.ts`, `src/app.ts` | `test/accounts.test.ts`, `test/orders.test.ts` | LIVE VERIFIED on 27 December: sign-up, login, logout, saved profile, separate users |
| M2 | Search filters, ETA, cart, order stages by simulator, closed restaurants | 15 | C-01 to C-09 | `src/search.ts`, `src/cart.ts`, `src/orders.ts` | `test/commerce.test.ts`, `test/quality.test.ts`, `test/chaos.test.ts` | LIVE VERIFIED on 27 December: all 120 menus, closed restaurants, other cities, cancelling. Every order stage on the earlier host |
| M3 | Eight MCP tools over Streamable HTTP with typed input and output; confirmation id needed to order | 20 | M-01 to M-04, O-01 to O-03 | `src/mcp.ts` | `test/mcp.test.ts`, `test/protocol.test.ts`, `docs/mcp-trace.md` | LIVE VERIFIED on 27 December. The ten-minute expiry was tested locally |
| M4 | Chat agent: several turns, one clarifying question, preview, waits for yes | 20 | AI-01 to AI-05 | `src/agent.ts`, `src/llm.ts` | `test/agent.test.ts`, `test/provenance.test.ts`, `test/outage.test.ts`, `evals/journeys.md` | LOCALLY VERIFIED with the real AI on 27 December, current prompt: 28 of 28 conversations one at a time |
| M5 | Guardrails in code: allergens, diet, asks again above ₹2,000, hidden instructions | 15 | L-01 to L-05, S-01 to S-05, O-04 | `src/constraints.ts`, `src/safety.ts`, `src/orders.ts` | `test/constraints.test.ts`, `test/preferences.test.ts`, `test/safety.test.ts`, `test/consent.test.ts`, `test/provenance.test.ts`, `test/mcp.test.ts` | LIVE VERIFIED on 27 December, including ₹1,999, ₹2,000 and ₹2,001 |
| M6 | Eval script for at least 25 sample requests, with results | 10 | E-01 to E-04, E-06 | `evals/` | `test/judge.test.ts`, `evals/results.md`, `docs/EVAL_FAILURES.md` | LOCALLY VERIFIED on 27 December, current prompt: 40 of 40, no violations. The wider unseen suites of G10 are not written |
| Engineering | Deployment, README, ARCHITECTURE.md, code quality, tests | 10 | Q-01 to Q-06 | `README.md`, `ARCHITECTURE.md`, `SECURITY.md`, `KNOWN_LIMITATIONS.md`, `docs/DEPLOY.md`, `render.yaml`, `.github/workflows/ci.yml` | `test/deploy.test.ts` | Documents and settings IMPLEMENTED. Deployed on Northflank. GitHub checks run the tests on an embedded and on a real PostgreSQL, and start the server with only its production packages |
| Eval token | `POST /api/eval/token` returns a fresh user's token that works as the MCP bearer token | in M3 | M-02 | `src/app.ts` | `test/mcp.test.ts`, `docs/mcp-trace.md` | LIVE VERIFIED on 27 December |
| G1 | Streaming replies with a readable tool trace | good to have | U-01, U-04 | `src/agent.ts`, `src/app.ts`, `web/src/Chat.tsx` | `test/agent.test.ts`, `test/tracking.test.ts`, `e2e/usual-and-tracking.sh` | LOCALLY VERIFIED with a scripted AI: each step is shown when it starts and when it ends, and an answer cut off by a lost connection or a reload is fetched again. Repeat with the real one |
| G2 | Remembers preferences, such as "your usual" | good to have | U-05 | `src/usual.ts`, `web/src/Usual.tsx` | `test/usual.test.ts`, `e2e/usual-and-tracking.sh` | LOCALLY VERIFIED. Asked for in five ways with the real AI, twice with a new allergy: right dish or honest refusal each time |
| G3 | Live order tracking pushed into the chat | good to have | U-01, U-06 | `src/orders.ts` (`orderNews`), `src/app.ts`, `web/src/main.tsx` | `test/tracking.test.ts`, `e2e/usual-and-tracking.sh` | LOCALLY VERIFIED. Pushed by the server; repeat on the live site, where a proxy sits in between |
| Bonus | Group orders by shared link | part of 30 | D-07 | `src/groups.ts`, `src/allocate.ts` | `test/groups.test.ts`, `test/allocate.test.ts`, browser check | LIVE VERIFIED on 27 December in two separate browsers |
| Bonus | Hinglish | part of 30 | D-08 | `src/agent.ts`, `src/query.ts` | `test/hinglish.test.ts`, `evals/journeys.ts` (P1 to P8) | LOCALLY VERIFIED: 8 of 8 pairs with the real AI saved the same rules in both languages |
| Plan | Ranking with reasons, smallest change that would work, decision receipts | supports M2 and M5 | D-01 to D-06 | `src/ranking.ts`, `src/search.ts`, `src/receipts.ts` | `test/ranking.test.ts`, `test/quality.test.ts`, `test/receipts.test.ts`, browser check | LOCALLY VERIFIED |
| Plan | Verification Lab at `/judge`: eight scenarios, a live MCP session, dataset and evaluation evidence | supports M5 and M6 | U-03 | `src/lab.ts`, `web/src/Lab.tsx` | `test/lab.test.ts`, browser check | LOCALLY VERIFIED |
| User request | Delivery city selector: nearest of six cities found in the browser, no map service, coordinates never sent | supports M1 and M2 | U-04 | `web/src/location.ts`, `web/src/Location.tsx` | `test/location.test.ts`, browser check with simulated positions | LOCALLY VERIFIED |

The brief does not split the 30 bonus marks between features. It says a bonus must work live, and that the project total is capped at 100.

## Gates

| Gate | State | What is still needed |
|---|---|---|
| G0 baseline and dataset | Closed | |
| G1 accounts | LIVE VERIFIED on 27 December, with an email and as a guest | |
| G2A search | LIVE VERIFIED on 27 December. Before that: LOCALLY VERIFIED | |
| G2B cart and orders | LIVE VERIFIED on 27 December; race tests pass on Neon | |
| G3 rules are kept | LIVE VERIFIED on 27 December. Before that: LOCALLY VERIFIED | |
| G4 missing evidence means no | LOCALLY VERIFIED | Repeat on the live site |
| G5 one approved order | LIVE VERIFIED on 27 December; 10 simultaneous confirmations on Neon gave one order | |
| G6 real AI | LOCALLY VERIFIED on 27 December, current prompt: 40 of 40 requests, 28 of 28 conversations one at a time (24 of 28 three at a time, when both free models were at their limit). Main model with the backup stepping in at the per-minute limit | Repeat on the live site. The free limits (15 requests a minute, 500 a day for each model) are too small for several users at once |
| G7 MCP | LIVE VERIFIED on 27 December. Before that: LOCALLY VERIFIED with MCP Inspector and a client written without the SDK | Cursor and Claude Desktop are documented but not tested |
| G8A ranking and recovery | LOCALLY VERIFIED | Repeat on the live site |
| G8B receipts | LOCALLY VERIFIED | Repeat on the live site |
| G8C group orders and Hinglish | LIVE VERIFIED on 27 December. Before that: LOCALLY VERIFIED, with friends choosing their own dishes in a second browser (`test/group-picks.test.ts`, `e2e/group-order.sh`) and 8 of 8 Hinglish pairs | One Hinglish request was tried live |
| G9 usable product | LOCALLY VERIFIED: every screen at 360, 768 and 1280 pixels, a keyboard-only order, pushed tracking, recovery of a cut answer, and "Your usual?", all with a scripted AI in the browser. The real AI was tested through the same chat address, not through the browser | A new person with the real AI on the live site |
| G10 wider evaluation | The 40 official requests are done | Unseen cases and the comparison are NOT STARTED |
| G11 deployment | Live on Northflank and Neon, with a spare copy on Render, all free. Measurements: `docs/DEPLOY.md` | Memory use and Neon's compute hours, which only the owner can see |
| G12 documents | Written, with the live link and live evidence | |
| G13 submission | NOT STARTED | |

## Trust boundary for consent

`preview_order` proves that a preview exists, not that a person approved it. In Genie the order is placed by code after the user's own yes, and `/api/chat` accepts only the person's own browser login (DF-17). An evaluator's or assistant's token gets `PERSON_ONLY` there: it cannot speak, read the conversation or leave a preview waiting. It orders through `/mcp`, with no web approval. A login proves whose account it is, not that a human is typing. For an outside assistant the server cannot see that conversation, so it saves `reported_by_outside_assistant` and claims nothing more. Above ₹2,000 the server always refuses the first attempt so that the assistant has to ask again.

## Browser tests

`npm run test:e2e` builds the screens and runs the scripts in `e2e/`. Add `-- ordering`, `-- refusal` or `-- genie` for one of them. Each run starts a private app on a free port with an empty in-memory database, checks every result against the database and the official data, and removes the users it made. The scripts refuse any other address, so they cannot touch development or live data. They need the Playwright CLI (`npm install -g @playwright/cli`) and Bash, which on Windows comes with Git.
