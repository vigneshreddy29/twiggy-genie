# Twiggy Genie

Order food by asking for it, in English or Hinglish. **The AI may suggest, but only code may decide.**

An AI that spends your money can misunderstand you, forget your allergy, or be tricked by text on a menu. In Twiggy, the AI only reads the request and picks tools. The server checks every dish, limit and approval, and places an order only after you say yes to the exact order you were shown.

| | |
|---|---|
| Live site | https://site--twiggy-genie--l2jnh8xfbrn9.code.run (free hosting in London; it does not sleep) |
| Try to break it | [https://site--twiggy-genie--l2jnh8xfbrn9.code.run/judge](https://site--twiggy-genie--l2jnh8xfbrn9.code.run/judge): eight attacks, a live MCP session and the evaluation results |
| MCP server | https://site--twiggy-genie--l2jnh8xfbrn9.code.run/mcp (needs a token: see [below](#connect-an-assistant-over-mcp)) |
| How it is built | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Limits, honestly | [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md) |

Food, payment and delivery are simulated. Nothing is charged or sent.

## Run it

You need Node 22.18 or newer (developed on 26.15). No database to install: without `DATABASE_URL` an embedded PostgreSQL is used.

```bash
npm ci
npm run build
npm start          # http://localhost:3000
```

No password is needed: choose **Start ordering** to continue as a guest, or create an account.

For the chat, copy `.env.example` to `.env` and add an API key from any OpenAI-compatible provider. The defaults are for Gemini. Without a key, everything except the chat works.

## Connect an assistant over MCP

Get a token for a new made-up user, then use it as a bearer token at `/mcp` (Streamable HTTP):

```bash
curl -X POST http://localhost:3000/api/eval/token -H "content-type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

```powershell
Invoke-RestMethod http://localhost:3000/api/eval/token -Method Post -ContentType application/json `
  -Body '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Eight tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`. Setup for MCP Inspector, Cursor and Claude Desktop, with the refusal codes: [docs/MCP.md](docs/MCP.md).

## What works

| Feature | State |
|---|---|
| Accounts by email or as a guest, profile, search, cart, orders with live stages, cancelling | Tested locally and on the live site |
| Eight MCP tools and the evaluator token | Tested locally with three different clients, and on the live site with MCP Inspector |
| Genie: several turns, one clear question when needed, preview, waits for yes | Tested with the real AI, in full locally and in a few conversations on the live site |
| Allergies, diet, spending limits, second question above ₹2,000, hidden instructions | Tested locally and on the live site |
| A receipt for every decision, and real alternatives when nothing fits | Tested locally |
| Group orders by link, where friends choose their own dishes | Tested locally and on the live site, in two separate browsers |
| "Your usual?" from your own past orders, order news pushed into the chat | Tested locally with the real AI |
| Hinglish | Tested with the real AI, in full locally and in one order on the live site |
| Voice, suggestions by time of day | Not built |

## Measured with the real AI

All 40 official requests, each with a new account, through the whole system: chat, AI, MCP, rules and database.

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

Conversations of several turns: **28 of 28** passed, run one at a time. Earlier the same evening, three at a time, 24 of 28 passed: both free AI models were at their limit or stalled, and we count that as a failure. Both suites measured the code just before two last small changes, explained in [docs/EVALUATION.md](docs/EVALUATION.md#which-code-was-measured). Every case: [requests](evals/results.md), [conversations](evals/journeys.md).

Code judges the results from the saved cart and orders, not from what the AI says. These 40 requests were also used to find and fix problems, so they are not an independent test. How it is measured, and what failed on the way: [docs/EVALUATION.md](docs/EVALUATION.md).

```bash
npm run eval             # the 40 requests; needs an API key and about 100 AI calls
npm run eval:journeys    # the conversations
```

## Test it

```bash
npm test                 # 321 tests, no AI and no key needed
npm run typecheck
npm run test:e2e         # six browser scripts; needs the Playwright CLI and Bash
```

Tests use an empty in-memory database. Every push also runs them on a real PostgreSQL server in GitHub Actions, and starts the server with only its production packages. To use your own server, set `TEST_DATABASE_URL` to an empty test database and add `--test-concurrency=1`.

## Deploy it

One Node service and one PostgreSQL database. It runs on Northflank with Neon; [render.yaml](render.yaml) describes the same service for Render. The steps are in [docs/DEPLOY.md](docs/DEPLOY.md).

## Documents

[Requirements and evidence](docs/REQUIREMENTS.md) · [Evaluation](docs/EVALUATION.md) · [Security](SECURITY.md) · [Dataset audit](docs/DATASET_AUDIT.md) · [Receipts, groups and Hinglish](docs/DECISIONS_AND_GROUPS.md) · [Defects found and fixed](docs/BASELINE.md)

## How AI was used to build it

- **Claude Code** (Anthropic) wrote most of the code, tests and documents, working from a written plan. It also audited the code against that plan, which found 17 defects ([list](docs/BASELINE.md)).
- **ChatGPT** (OpenAI) helped with planning, reviews and deployment guidance. It tested the live site independently and helped find why the first Northflank start crashed: a package the server needs was listed as a development package.
- **The owner** set the idea and scope, approved each phase before it began, and decides on accounts, spending, publishing and submission.
- **Gemini** is the AI inside the product. It wrote none of the code.

Dish pictures show the kind of dish, not a restaurant's own plate. They are from Wikimedia Commons, with authors and licences listed on the menu page.
