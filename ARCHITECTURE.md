# Architecture

**The AI may suggest, but only code may decide.** The AI reads what a person wants and picks tools. Every rule, price and order is decided by the server.

## The parts

```mermaid
flowchart TB
  person([Person in a browser]) -->|login cookie| web[Web API and screens]
  outside([Claude Desktop, Cursor, an evaluator]) -->|bearer token| mcp
  web -->|chat message| genie[Genie, the AI agent]
  genie <-->|text and tool choices| llm[(AI provider)]
  genie -->|own token, 7 of 8 tools| mcp[MCP server at /mcp]
  web --> rules
  mcp --> rules[Rules and commerce, plain code]
  rules --> db[(PostgreSQL)]
  data[/Official restaurants and dishes/] --> rules
```

Everything runs as one Node process, so there is one thing to deploy and one place where rules live.

| Part | Files |
|---|---|
| Web API, login, streaming | `src/app.ts`, `src/users.ts`, `src/server.ts`, `src/stop.ts` |
| MCP server, eight tools | `src/mcp.ts` |
| Genie and the AI providers | `src/agent.ts`, `src/cards.ts`, `src/speech.ts`, `src/llm.ts` |
| What a person may eat and spend | `src/safety.ts`, `src/limits.ts`, `src/constraints.ts` |
| Search, ranking, no-match help | `src/search.ts`, `src/query.ts`, `src/ranking.ts` |
| Cart, preview, order, receipts | `src/cart.ts`, `src/orders.ts`, `src/receipts.ts` |
| Group orders, "your usual" | `src/groups.ts`, `src/allocate.ts`, `src/usual.ts` |
| Judge lab | `src/lab.ts` |
| Database and migrations | `src/db.ts` |
| Screens | `web/src/` |

## Who is trusted with what

| Who | Token | Can | Cannot |
|---|---|---|---|
| Person in the browser | `session` cookie | Everything on their own account, including removing a rule | See anyone else's data |
| Outside assistant | `mcp` or `eval` bearer token | Use the eight tools | Remove an allergy, edit the profile, make tokens, use Genie's chat, read past orders for "your usual" |
| Genie | `genie`, for one message | Use seven tools | Place an order: it is never given `place_order` |
| Restaurant text | None | Be shown after filtering | Reach the AI if it does not look like a plain description |

Genie connects to `/mcp` like any other client. It has no shortcut around the rules.

## From request to order

```mermaid
sequenceDiagram
  participant P as Person
  participant G as Genie
  participant S as Server rules
  participant D as PostgreSQL
  P->>G: "Order one idli sambar, no nuts, under 300"
  G->>S: search, then add_to_cart (code adds the allergy and limit it heard)
  S->>D: save the rules, then check the dish
  G->>S: preview_order
  S->>D: save confirmation id + fingerprint of cart, prices, address and rules
  G-->>P: the real total, time and address
  P->>G: "yes"
  Note over G,S: Code reads the yes and places the order. The AI is not asked.
  S->>D: one transaction: lock, compare fingerprint, check every rule again
  D-->>P: one order and its receipt, or a refusal with the reason
```

A confirmation works once, for ten minutes, for exactly what was shown. Any change to the cart, address or rules makes it useless, even if the change is undone. Above ₹2,000 the first attempt is always refused, so the person must be asked again.

## Rules have three levels

| Level | Examples | Who can relax it |
|---|---|---|
| Protected | Allergies | Only the person, on their own screen |
| Strict | Diet, spending limit, time limit | Only the person |
| Preference | Spicy, cheapest first | Affects order of results only |

If the data cannot answer (a sesame allergy, for example, since dishes do not list sesame), the answer is no, with an honest reason.

## Data

```mermaid
erDiagram
  users ||--o{ tokens : "has (hash only)"
  users ||--o{ constraints : "allergies, diet, limits, tastes"
  users ||--|| carts : has
  carts ||--o{ cart_items : holds
  users ||--o{ previews : "confirmation ids"
  previews |o--o| orders : "makes at most one"
  orders ||--o{ order_items : contains
  users ||--o{ receipts : "decisions"
  users ||--o| chats : has
  users ||--o{ groups : hosts
  groups ||--o{ group_members : "choose their own dishes"
```

Restaurants and dishes come from the official files in `data/`, are read at startup and never edited. Changes to the tables are numbered migrations in `src/db.ts`, applied once each when the server starts, under a lock.

An order's status is worked out from the time it was placed. It survives restarts and needs no background job.

## When things fail

| What fails | What happens |
|---|---|
| Five identical confirmations at once | The preview row is locked. One order is made, four are refused. The database also forbids two orders for one confirmation |
| The server stops while ordering | The transaction is undone, or it was complete. There is no half order |
| The reply is lost after an order was saved | The server looks for the order before saying anything, so it never claims "nothing was ordered" wrongly |
| The main AI model fails or hits its limit | The backup model answers. If both fail, Genie does a plain menu search or says so honestly. The menu and cart work without any AI |
| The connection breaks during an answer | The server finishes and saves it, and the page fetches it. The message is not sent twice |
| The connection breaks while following an order | The browser reconnects and says what it saw last. Missed steps arrive in order |
| A new version starts | Requests get eight seconds to finish, then connections close |

## Decisions and what they cost

| Decision | Why | Cost |
|---|---|---|
| One service, not several | One set of rules, simple to deploy and explain | Parts cannot be scaled separately |
| Genie goes through its own MCP server | Proves that the public tools are enough and safe | Each tool call is a local network trip |
| The AI never gets `place_order` | A tricked AI cannot use a tool it does not have | Code must recognise "yes" in English and Hinglish. When unsure, it asks again |
| Code also listens for allergies and limits | The AI sometimes forgets to pass them on | Word lists must be maintained |
| PostgreSQL everywhere, embedded on a laptop | The same SQL in tests and online | The embedded one handles one connection at a time, so races need a real server |
| No vector database | About 3,000 structured dishes need exact filters | Unusual words may not be understood |
| Order news sleeps until the next step is due, and looks at the database every five seconds | Few queries, and always the true status | A cancellation made elsewhere can take five seconds to show |

More detail: [security](SECURITY.md), [MCP](docs/MCP.md), [receipts, groups and Hinglish](docs/DECISIONS_AND_GROUPS.md), [known limits](KNOWN_LIMITATIONS.md).
