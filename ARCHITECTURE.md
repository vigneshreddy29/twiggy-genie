# Architecture

**The AI may suggest, but only code may decide.** Twiggy Genie is one Node process and one PostgreSQL database. The AI reads what a person wants and chooses tools. Plain TypeScript checks every rule, works out every price and places every order.

[System](#system) | [From request to order](#from-request-to-order) | [Data](#data) | [Trust and safety](#trust-and-safety) | [Decisions](#decisions-and-what-they-cost) | [Failures](#when-things-fail) | [Diagram source](docs/DIAGRAMS.md)

## System

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/diagram-system-dark.png">
  <img src="docs/assets/diagram-system-light.png" alt="A browser reaches the web API with a session cookie, and an outside assistant reaches the MCP server with a bearer token. Genie sits between the web API, the AI provider and the MCP server. The web API and the MCP server both go through one box of rules and commerce code, which alone uses PostgreSQL and the official food data.">
</picture>

The large box is one Node process. Every path to an order passes through the green box. Genie connects to `/mcp` like any other client and has no shortcut around the rules.

| Part | Where to look |
|---|---|
| Web API, login, streaming | [`app.ts`](src/app.ts), [`users.ts`](src/users.ts), [`server.ts`](src/server.ts) |
| Genie and the AI providers | [`agent.ts`](src/agent.ts), [`llm.ts`](src/llm.ts) |
| MCP server | [`mcp.ts`](src/mcp.ts) |
| What a person may eat and spend | [`constraints.ts`](src/constraints.ts), [`safety.ts`](src/safety.ts), [`limits.ts`](src/limits.ts) |
| Search and ranking | [`search.ts`](src/search.ts), [`ranking.ts`](src/ranking.ts) |
| Cart, preview, order, receipt | [`cart.ts`](src/cart.ts), [`orders.ts`](src/orders.ts), [`receipts.ts`](src/receipts.ts) |
| Group orders | [`groups.ts`](src/groups.ts), [`allocate.ts`](src/allocate.ts) |
| Screens, in React | [`web/src`](web/src) |

## From request to order

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/diagram-order-dark.png">
  <img src="docs/assets/diagram-order-light.png" alt="A person asks Genie for a dish. Genie searches, adds it to the cart and asks for a preview. The server saves a confirmation, and Genie shows the exact order. After the person says yes, code places the order: the server checks every rule again and returns one order with a receipt, or no order with the reason.">
</picture>

The fingerprint covers the cart, prices, address and rules. A confirmation works once, for ten minutes, for exactly what was shown. Any change makes it useless, even if the change is undone. Above ₹2,000 the first attempt is always refused, so the person must be asked again.

## Data

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/diagram-data-dark.png">
  <img src="docs/assets/diagram-data-light.png" alt="A user has tokens, constraints, one cart with items, previews, receipts, a chat and groups with members. A preview makes at most one order, and an order contains its items.">
</picture>

- **Food data is not in the database.** The official restaurants and dishes are read from `data/` at startup and never edited.
- **An order keeps its own copy** of each dish name and price.
- **Order status is worked out from the time it was placed.** It survives restarts and needs no background job.
- **Table changes are numbered migrations** in [`db.ts`](src/db.ts), applied once each at startup, under a lock.

## Trust and safety

| Who | Can | Cannot |
|---|---|---|
| Person in the browser | Do everything on their own account | See anyone else's data |
| Outside assistant | Use the eight tools | Remove an allergy, edit the profile or use Genie's chat |
| The AI inside Genie | Choose from seven tools | Place an order: it is never offered `place_order` |
| Restaurant text | Be shown after filtering | Reach the AI unless it looks like a plain description |

Rules have three levels:

- **Protected:** allergies. Only the person can remove one, on their own screen.
- **Strict:** diet, spending limit and time limit. Only the person can relax them.
- **Preference:** tastes such as "spicy" or "cheapest". These only change the order of results.

Missing evidence means no. Dishes do not list sesame, for example, so a sesame allergy blocks every order and says why. Threats, defences and the test for each are in [SECURITY.md](SECURITY.md).

## Decisions and what they cost

| Decision | Why | Trade-off |
|---|---|---|
| Genie goes through its own MCP server | Proves that the public tools are enough and safe | Each tool call is a local network trip |
| The AI never gets `place_order` | A tricked AI cannot use a tool it does not have | Code must recognise "yes" in English and Hinglish. When unsure, it asks again |
| Code also listens for allergies and limits | The AI sometimes forgets to pass them on | Word lists must be maintained |
| One service, not several | One set of rules, simple to deploy and explain | Parts cannot be scaled separately |
| PostgreSQL everywhere, embedded on a laptop | The same SQL in tests and online | The embedded one handles one connection at a time, so races need a real server |
| No vector database | About 3,000 structured dishes need exact filters | Unusual words may not be understood |

## When things fail

| What fails | What happens |
|---|---|
| Five identical confirmations arrive at once | A row lock lets one through. One order is made and four are refused |
| The server stops while ordering | The transaction is complete or undone. There is no half order |
| The reply is lost after an order was saved | The server looks for the order before it answers, so it never wrongly says "nothing was ordered" |
| The main AI model fails or hits its limit | A backup model answers. If both fail, Genie does a plain menu search or says so. The menu and cart need no AI |
| The connection breaks during an answer | The server finishes and saves it, and the page fetches it. The message is not sent twice |

The food data, the free AI limits and the small free server set the real boundaries. They are described in [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md).
