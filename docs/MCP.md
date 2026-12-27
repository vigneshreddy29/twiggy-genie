# Connect an AI assistant to Twiggy

Twiggy is a standard MCP server at `/mcp` (Streamable HTTP). Each request needs `Authorization: Bearer <token>`, and the token decides whose cart and orders are used. `BASE` below is the site's address: `https://site--twiggy-genie--l2jnh8xfbrn9.code.run`, or `http://localhost:3000` on a laptop.

## 1. Get a token

For a test, this creates a new made-up user. The token lasts 7 days.

```bash
curl -X POST BASE/api/eval/token -H "content-type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

For a real account, a signed-in person calls `POST /api/mcp-token`. That token lasts 60 days, and `DELETE /api/mcp-token` cancels it.

Treat a token like a password: do not commit it or post it.

## 2. Add the server

| Client | Setup | Tested by us |
|---|---|---|
| MCP Inspector 2.21.0 | See below | Yes, all eight tools: [trace](mcp-trace.md) |
| Official TypeScript SDK client | `test/mcp.test.ts` | Yes, on the 2025 and 2026 protocols |
| Cursor | `mcp.json`, below | Not yet |
| Claude Desktop | Through the `mcp-remote` bridge, below | Not yet |

**MCP Inspector**

```bash
npx @modelcontextprotocol/inspector@2.21.0 --cli BASE/mcp --transport http \
  --header "Authorization: Bearer TOKEN" --method tools/list
```

**Cursor**

```json
{ "mcpServers": { "twiggy": { "url": "BASE/mcp", "headers": { "Authorization": "Bearer TOKEN" } } } }
```

**Claude Desktop**, in `claude_desktop_config.json`

```json
{ "mcpServers": { "twiggy": { "command": "npx",
  "args": ["-y", "mcp-remote", "BASE/mcp", "--header", "Authorization:${AUTH}"],
  "env": { "AUTH": "Bearer TOKEN" } } } }
```

## 3. Tools

| Tool | What it does |
|---|---|
| `search_restaurants` | Open restaurants in the user's city with dishes that fit. When nothing fits, it says why and lists real alternatives |
| `get_menu` | One restaurant's menu, marking what this user can order |
| `add_to_cart` | Adds, changes, replaces or removes a dish |
| `view_cart` | The cart and the limits in force |
| `preview_order` | The real total, time and address, with a `confirmation_id` valid for 10 minutes |
| `place_order` | Needs that `confirmation_id`. Each one can make only one order |
| `track_order` | Status and history |
| `cancel_order` | Works until the kitchen starts preparing |

A normal order is: search, add to cart, preview, **show the person the preview and wait for their yes**, place.

## 4. What the server refuses, whatever the assistant says

| Code | When |
|---|---|
| `ALLERGEN_BLOCKED`, `DIET_BLOCKED` | The dish conflicts with the profile or with an allergy mentioned earlier |
| `CONFIRMATION_INVALID`, `CONFIRMATION_USED` | The id was invented, belongs to someone else, or was already used |
| `CONFIRMATION_EXPIRED` | The preview is more than 10 minutes old. Preview again |
| `HIGH_VALUE_CONFIRMATION_REQUIRED` | The first attempt above ₹2,000. The person must be asked again |
| `CART_CHANGED`, `GROUP_CHANGED` | The cart, or a group order made in the app, changed after the preview. Preview again |
| `GROUP_CART` | A group order cannot be edited dish by dish, because each dish belongs to one person |
| `TOO_MANY_REQUESTS` (HTTP 429) | More than 600 requests a minute from one user. Wait 60 seconds |

Every refusal has a `receipt_id`. Previews and orders have one too. The person can read the full record in the app; see [how receipts work](DECISIONS_AND_GROUPS.md).

An assistant can add an allergy but cannot remove one. Only the person can, in the app.

The server cannot see an outside assistant's conversation. It records such orders as `reported_by_outside_assistant` and does not claim to have seen the person say yes.

## Same rules for everyone

Genie is an ordinary client of this same `/mcp` endpoint, with its own short-lived token. The web API calls the same functions. No client has a way around the rules.

Genie's own chat, `/api/chat`, is only for a person signed in on the website. A token from this page gets `PERSON_ONLY` there.

## Repeat the check

```bash
npm install --prefix ../inspector --ignore-scripts @modelcontextprotocol/inspector@2.21.0
INSPECTOR=../inspector/node_modules/@modelcontextprotocol/inspector/clients/launcher/build/index.js npm run check:mcp
```

Set `TWIGGY_URL` as well to check a deployed site.
