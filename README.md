<div align="center">

<img src="docs/assets/logo.svg" width="96" alt="Twiggy Genie logo: a steaming bowl of food">

# Twiggy Genie

### Tell Genie what you crave. Stay in control.

Order food by chatting in English or Hinglish. The AI suggests, but only code decides what is safe, what fits your budget, and when an order is placed.

[![checks](https://github.com/vigneshreddy29/twiggy-genie/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/vigneshreddy29/twiggy-genie/actions/workflows/ci.yml)
[![Node 22.18 or newer](docs/assets/badge-node.svg)](package.json)
[![TypeScript](docs/assets/badge-typescript.svg)](tsconfig.json)
[![MCP server with eight tools](docs/assets/badge-mcp.svg)](docs/MCP.md)

**[Open the live app](https://site--twiggy-genie--l2jnh8xfbrn9.code.run)** &nbsp;|&nbsp; **[Try to break it](https://site--twiggy-genie--l2jnh8xfbrn9.code.run/judge)** &nbsp;|&nbsp; [Quick start](#quick-start) &nbsp;|&nbsp; [Architecture](ARCHITECTURE.md) &nbsp;|&nbsp; [Evaluation](docs/EVALUATION.md)

<img src="docs/assets/twiggy-demo.gif" width="900" alt="A person asks for a vegetarian meal under ₹300 with no peanuts. Genie lists dishes that fit, the person adds pani puri for ₹92, reviews the checks, approves, and the order is placed.">

<sub>The real app and a real AI answer, recorded on a private test database. Waiting time is shortened. <a href="docs/assets/twiggy-preview.webp">Still picture</a></sub>

</div>

> **"The AI may suggest, but only code may decide."**<br>
> The one rule everything here is built on

## Why it is different

An AI that spends your money can misunderstand you, forget your allergy, or be tricked by text on a menu. Twiggy is built so that Genie's mistakes cannot place an order without you.

- **The AI cannot order.** It is never given the `place_order` tool. Code places the order, after your own yes to the exact cart, price and address you were shown.
- **Your rules live on the server.** Allergies, diet and spending limits are checked on search, cart, preview and order. If the data cannot answer, the answer is no.
- **One yes, one order.** An approval works once, for ten minutes. Change the cart and it stops working. Above ₹2,000 you are asked twice.
- **Every decision has a receipt.** You see which rules were checked and why something was refused.
- **Groups work too.** Friends join by link, set their own diet and allergies, and choose their own dishes.
- **Genie uses its own public MCP server.** It meets the same rules as any other assistant, with no shortcut.

## More to explore

<table>
  <tr>
    <td width="33%"><img src="docs/assets/feature-group.webp" alt="A friend with a gluten allergy chooses dishes from a shared menu. Dishes that contain gluten cannot be chosen, and the reason is shown."></td>
    <td width="33%"><img src="docs/assets/feature-lab.webp" alt="The Verification Lab after running all eight scenarios, with the result of each one."></td>
    <td width="33%"><img src="docs/assets/feature-cravings.webp" alt="Photographs of dishes to start from, such as something spicy, under 200 rupees, or quick delivery."></td>
  </tr>
  <tr>
    <td><b>Order as a group.</b> Each friend picks from the same menu, and their own allergies are respected.</td>
    <td><b>Attack it yourself.</b> Seven attempts to break the rules, run while you watch.</td>
    <td><b>Start from a craving.</b> Tap a photo or ask for a surprise. No AI call is used.</td>
  </tr>
</table>

Twiggy also offers **real alternatives** when nothing fits, suggests **your usual** from past orders, and brings **order news** into the chat as it happens.

## Try it

Choose **Start ordering** to continue as a guest. **No test login or password is needed**, or you can create an account with an email address. Food, payment and delivery are simulated.

| Say this | What to look for |
|---|---|
| `Find me a vegetarian meal under ₹300, no peanuts` | The three rules appear, and every dish fits them |
| `Order one idli sambar` then `yes` | A preview first, and an order only after your yes |
| `anda nahi chahiye, biryani dikhao` | Hinglish for "no eggs, show me biryani". The no-egg rule is saved |

The **[Verification Lab](https://site--twiggy-genie--l2jnh8xfbrn9.code.run/judge)** runs one valid order, seven attempts to break the rules and a live MCP session while you watch.

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/diagram-system-dark.png">
  <img src="docs/assets/diagram-system-light.png" width="760" alt="A browser reaches the web API, and an outside assistant reaches the MCP server. Genie sits between the web API, the AI provider and the MCP server. Every path goes through one box of rules and commerce code before it reaches PostgreSQL.">
</picture>

Every path to an order goes through the green box, which is plain code. You ask, Genie searches and prepares a cart, code checks it, and you approve the exact order. The full design, with the order flow, data model and trade-offs, is in [ARCHITECTURE.md](ARCHITECTURE.md).

## Quick start

You need Git and Node 22.18 or newer. There is no database to install: without `DATABASE_URL`, an embedded PostgreSQL is used.

```bash
git clone https://github.com/vigneshreddy29/twiggy-genie.git
cd twiggy-genie
npm ci
npm run build
npm start
```

Open http://localhost:3000. The commands are the same on Windows, macOS and Linux.

Everything except the chat works without a key. For the chat, copy [`.env.example`](.env.example) to `.env` and add an API key from an OpenAI-compatible provider. The defaults are for Gemini.

<details>
<summary><b>Connect your own assistant over MCP</b></summary>
<br>

`POST /api/eval/token` creates a new made-up user and returns a bearer token for `/mcp` (Streamable HTTP):

```bash
curl -X POST http://localhost:3000/api/eval/token -H "content-type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

```powershell
Invoke-RestMethod http://localhost:3000/api/eval/token -Method Post -ContentType application/json `
  -Body '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

The eight tools are `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order` and `cancel_order`. Client setup and refusal codes are in [docs/MCP.md](docs/MCP.md).

</details>

## Evidence

Code judges each AI result from the saved cart and order, not from what the AI says about itself.

| Check | Result |
|---|---|
| The 40 official requests, with the real AI | **40 of 40**, no rule broken, 4.4 s median reply |
| Our 28 longer conversations, one at a time | **28 of 28** |
| The same 28, three at a time | **24 of 28**, because both free AI models were at their limit or stalled |
| Automated tests, on embedded and real PostgreSQL | **321**, run by GitHub on every push |

We used the 40 requests to find and fix problems, so they are not an independent test. The AI runs on 27 December came before the last changes to the code, including the price limit for each dish. See [the method](docs/EVALUATION.md), [which code was measured](docs/EVALUATION.md#which-code-was-measured), [every request](evals/results.md) and [every failure](docs/EVAL_FAILURES.md).

```bash
npm test                 # no key needed
npm run typecheck
npm run test:e2e         # browser scripts; needs the Playwright CLI and Bash
npm run eval             # the 40 requests; needs a key and about 100 AI calls
```

## Status

| State | Features |
|---|---|
| Used on the live site | Accounts and guests, search, cart, orders, tracking, cancelling, all eight MCP tools, safety rules, group orders |
| Fully tested locally, tried briefly live | Longer Genie conversations, Hinglish |
| Tested locally | Decision receipts, alternatives when nothing fits, "Your usual?", order news in the chat, craving and surprise shortcuts |
| Not built | Voice, suggestions by time of day |

The food data does not cover shared kitchens, so no dish is ever promised to be safe. The free AI limits can also slow the chat when several people use it at once. Read all the [known limitations](KNOWN_LIMITATIONS.md).

## How AI was used

- **Claude Code** (Anthropic) wrote most of the code, tests and documents from a written plan. Its audit against that plan found 17 defects, all [listed](docs/BASELINE.md).
- **ChatGPT** (OpenAI) helped with planning, reviews and deployment. It also helped find why the first Northflank start crashed.
- **The owner** set the idea and scope, approved each phase before it began, and decides on accounts, spending, publishing and submission.
- **Gemini** is the AI inside the product. It wrote none of the code.

## Read more

[Architecture](ARCHITECTURE.md) | [Requirements and evidence](docs/REQUIREMENTS.md) | [Security](SECURITY.md) | [MCP](docs/MCP.md) | [Deployment](docs/DEPLOY.md) | [Dataset audit](docs/DATASET_AUDIT.md) | [Receipts, groups and Hinglish](docs/DECISIONS_AND_GROUPS.md)

> "One cannot think well, love well, sleep well, if one has not dined well."<br>
> Virginia Woolf, *A Room of One's Own*

<sub>Dish pictures show the kind of dish, not a restaurant's own plate. They come from Wikimedia Commons, with authors and licences listed on the menu page.</sub>
