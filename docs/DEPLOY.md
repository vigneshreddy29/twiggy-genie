# Deploy

One Node service that serves the site, the API and `/mcp`, plus one PostgreSQL database. Prepared for the free plans of Render and Neon, both in Singapore; any host that runs Node 22.18 or newer works. **These steps have not been carried out yet.**

## Settings

| Name | Value |
|---|---|
| `DATABASE_URL` | The database's connection string, with SSL. Required: with `NODE_ENV=production` the server refuses to start without it |
| `NODE_ENV` | `production` |
| `LLM_API_KEY` | The AI key. Without it the chat is off and everything else works |
| `LLM_BASE_URL`, `LLM_MODEL`, `LLM_BACKUP_MODEL` | As in `.env.example` |
| `PORT` | Set by the host |

Type secrets into the host's settings. Never put them in a file in the repository.

## Steps

1. **Neon:** create a project in Singapore. Add a second database, `twiggy_test`, and run the tests on it before the first release:
   `node --env-file=.env --test --test-concurrency=1 "test/*.test.ts"`, with its address as `TEST_DATABASE_URL` in `.env`. The real database's address goes only into Render.
2. **GitHub:** push the commit to release. Wait for both checks (`embedded` and `postgres`) to pass. The second runs the tests on a real PostgreSQL server.
3. **Render:** New, Blueprint, choose the repository. Render reads `render.yaml` and asks for `DATABASE_URL` and `LLM_API_KEY`.
4. The tables are created at the first start.

## Staying free

Do not add a payment card to either service. Without one, going over a limit pauses the service instead of costing money.

| Limit, checked on 27 December 2026 | What it means here |
|---|---|
| Render: sleeps after 15 minutes without visitors | The next visitor waits about a minute. We do not send artificial traffic to prevent it |
| Render: 750 hours a month | Enough for this one service all month |
| Neon: 100 compute hours a month, about 400 hours of the smallest size | The database sleeps after 5 idle minutes. `/healthz` never wakes it, order news ends with the delivery, and group pages stop asking when nobody looks |
| Neon: 1 GB of storage | Restaurants and dishes are read from files, not stored in the database, so it holds only people and orders |

## Check the release

| Check | Expected |
|---|---|
| `/healthz` | `{"ok":true}`. The host uses this one; it does not touch the database |
| `/readyz` | `{"ready":true}`: the database answers |
| `/judge`, Run all 8 | All as expected. It uses made-up users and deletes them |
| `TWIGGY_URL=https://... npm run check:mcp` | All eight tools pass from outside |
| A new guest on a phone, on another network | Can order with the real AI, and sees the order move without reloading |

`TWIGGY_URL=https://... npm run eval` measures the live site. It creates guests there and uses AI quota.

## Going back

Deploy the previous commit in Render's dashboard. Database changes so far only add columns or tables after version 2, so the previous code still runs. Neon can restore the database to an earlier moment; how far back depends on the plan.
