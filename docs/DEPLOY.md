# Deploy

One Node service that serves the site, the API and `/mcp`, plus one PostgreSQL database. Any host that runs Node 22.18 or newer works. It runs at https://site--twiggy-genie--l2jnh8xfbrn9.code.run on Northflank since 27 December 2026, with a Neon database; both are in London and on free plans. An earlier copy on Render, with its own Neon database in Singapore, is kept as a spare.

## Settings

| Name | Value |
|---|---|
| `DATABASE_URL` | The database's connection string, with SSL. Required: with `NODE_ENV=production` the server refuses to start without it |
| `NODE_ENV` | `production` |
| `LLM_API_KEY` | The AI key. Without it the chat is off and everything else works |
| `LLM_BASE_URL`, `LLM_MODEL`, `LLM_BACKUP_MODEL` | As in `.env.example` |
| `PROXY_HOPS` | How many proxies stand in front of the app. Leave it out on Northflank, where the default `1` is right; `3` on Render. Request limits need it to recognise a visitor |
| `PORT` | `8080` on Northflank. Render sets its own |

Type secrets into the host's settings. Never put them in a file in the repository.

## Steps

1. **Neon:** create a project near the host. Add a second database, `twiggy_test`, and run the tests on it before the first release:
   `node --env-file=.env --test --test-concurrency=1 "test/*.test.ts"`, with its address as `TEST_DATABASE_URL` in `.env`. The real database's address goes only into the host's settings.
2. **GitHub:** push the commit to release. Wait for the three checks (`embedded`, `production` and `postgres`) to pass. `production` starts the server with only its production packages, and `postgres` runs the tests on a real PostgreSQL server.
3. **Northflank:** one combined service from this repository, branch `main`, built with the Heroku buildpack, one instance. Set the values above, port 8080 as public HTTP, and a readiness probe on `/healthz`. Start a build of the commit to release.
   **Or Render:** New, Blueprint, choose the repository. Render reads `render.yaml` and asks for `DATABASE_URL` and `LLM_API_KEY`.
4. The tables are created at the first start.

## Staying free

Choose only free plans, and look at the billing page now and then. Northflank asks for a payment method even for its free plan; its price page does not say what happens above the free allowance. Render and Neon work without a card, and then pause at a limit instead of costing money.

| Limit, checked on 27 December 2026 | What it means here |
|---|---|
| Northflank free plan: 0.2 shared CPU, 512 MB, one instance | It does not sleep, so there is no slow first visit. Not tested under heavy load |
| Render: sleeps after 15 minutes without visitors | The next visitor waits up to a minute. We do not send artificial traffic to prevent it |
| Render: 750 hours a month | Enough for one service all month |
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

Deploy the previous commit from the host's dashboard. Database changes so far only add columns or tables after version 2, so the previous code still runs. Neon can restore the database to an earlier moment; how far back depends on the plan.

## Measured on Northflank, 27 December 2026

From a laptop in India. All users were made up.

| Check | Result |
|---|---|
| `/readyz`, on a new connection each time | 0.6 to 0.8 s |
| All 120 menus over `/mcp`, four at a time | 3,000 dishes equal to the official file; 0.24 s each at the median, 0.43 s at the 95th percentile |
| `/mcp` with MCP Inspector | 13 of 13 checks, all eight tools: [mcp-trace.md](mcp-trace.md) |
| `/judge` | 8 of 8 as expected, in 9 s |
| Orders of exactly ₹1,999, ₹2,000 and ₹2,001 | The first two were placed; the third needed a second yes |
| Request limits | Of 41 requests against a limit of 30, exactly 30 passed. 40 more with invented addresses were all refused. Two visitors on different networks were not tested |

Our first start there crashed. The host removes development packages after the build, and `@modelcontextprotocol/client`, which the server needs, was listed as one. It is a production package now, and the `production` check on GitHub would catch the same mistake.

## Measured on Render, 27 December 2026

From a laptop in India. All users were made up.

| Check | Result |
|---|---|
| `/readyz`, which asks the database once, ten times | 0.16 to 0.23 s |
| First screen on a phone-size screen with an empty cache | 0.9 to 1.3 s, 281 KB |
| Real AI: a request that ends in a preview | 2 to 8 s; the first words after 1 to 4 s |
| "Yes" to the order being placed, decided by code | 1.1 s |
| Following one order to its delivery | Five steps on one connection, each within 0.3 s |
| `/mcp` from outside with MCP Inspector | 13 of 13 checks, all eight tools: [mcp-trace.md](mcp-trace.md) |
| `/judge` | 8 of 8 as expected |
| Database tests on Neon (PostgreSQL 18.7) | 163 of 163; 10 simultaneous confirmations from two processes gave one order |
| Idle server with health checks | No database queries and no open connections |
| First visit after 45 quiet minutes, measured once | The app answered after 25 s. Before that Render sent one 502 error and then its own loading page |

On the morning of 27 December the site was away for about half an hour. Render's log shows that a deployment began at 11:01:44, but Render ran our start command only at 11:15:16. The app was then listening after 6 seconds. That deployment timed out, a port check failed although the app said it was listening, and the start at 11:34:37 worked, again in 6 seconds. So the wait was at Render and not in the app.

While looking for the cause we found that our start could wait for ever for a database that signs in and then stays silent. That did not cause this outage. It now gives up after 10 seconds and tries three times.

Two faults showed only here. Request limits counted a proxy's address instead of the visitor's (`PROXY_HOPS`). A message sent before the saved chat had loaded could leave the page blank or lose the answer. Both have a test that failed before the fix.
