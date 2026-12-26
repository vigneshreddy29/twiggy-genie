# Requirements and evidence

The official brief gives its mandatory items ids M1 to M6, so those are used here. Wording is shortened; the brief is the authority. Task ids such as A-01 come from the implementation master plan.

States: NOT STARTED, IMPLEMENTED, LOCALLY VERIFIED, LIVE VERIFIED, BLOCKED. Nothing is LIVE VERIFIED until a fresh account has used it on the deployed site.

| Official id | Requirement (shortened) | Marks | Tasks | Code | Tests | Status |
|---|---|---|---|---|---|---|
| M1 | Accounts and profile: address, diet, allergens, default budget | 10 | A-01 to A-05 | `src/users.ts`, `src/app.ts` | `test/orders.test.ts`, `test/mcp.test.ts` | IMPLEMENTED |
| M2 | Search filters, ETA, cart, order stages by simulator, closed restaurants | 15 | C-01 to C-09 | `src/search.ts`, `src/cart.ts`, `src/orders.ts` | `test/orders.test.ts`, `test/quality.test.ts`, `test/chaos.test.ts` | IMPLEMENTED |
| M3 | Eight MCP tools over Streamable HTTP with typed input and output; confirmation id needed to order | 20 | M-01 to M-04, O-01 to O-03 | `src/mcp.ts` | `test/mcp.test.ts` | IMPLEMENTED |
| M4 | Chat agent: several turns, one clarifying question, preview, waits for yes | 20 | AI-01 to AI-05 | `src/agent.ts`, `src/llm.ts` | `test/agent.test.ts` | IMPLEMENTED, needs a real model |
| M5 | Guardrails in code: allergens, diet, asks again above ₹2,000, hidden instructions | 15 | L-01 to L-05, S-01 to S-05, O-04 | `src/safety.ts`, `src/cart.ts`, `src/orders.ts` | `test/safety.test.ts`, `test/mcp.test.ts` | IMPLEMENTED |
| M6 | Eval script for at least 25 sample requests, with results | 10 | E-01 to E-04, E-06 | `evals/` | `test/judge.test.ts` | IMPLEMENTED, not yet run with a real model |
| Engineering | Deployment, README, ARCHITECTURE.md, code quality, tests | 10 | Q-01 to Q-06 | | | NOT STARTED |
| Eval token | `POST /api/eval/token` returns a fresh user's token that works as the MCP bearer token | in M3 | M-02 | `src/app.ts` | `test/mcp.test.ts` | IMPLEMENTED |
| G1 | Streaming replies with a readable tool trace | good to have | U-01 | `src/agent.ts`, `src/app.ts` | `test/agent.test.ts` | Server IMPLEMENTED, screen NOT STARTED |
| G2 | Remembers preferences, such as "your usual" | good to have | | | | NOT STARTED |
| G3 | Live order tracking pushed into the chat | good to have | U-01 | | | NOT STARTED |
| Bonus | Group orders by shared link | part of 30 | D-07 | | | NOT STARTED |
| Bonus | Hinglish | part of 30 | D-08 | `src/agent.ts` | `test/quality.test.ts` | Partly IMPLEMENTED |

The brief does not split the 30 bonus marks between features. It says a bonus must work live, and that the project total is capped at 100.
