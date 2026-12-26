# Known limitations

## Food safety
- Twiggy knows only what the official dataset says. It covers dairy, egg, gluten, peanut, shellfish, soy and tree nuts. Fish is judged from dish names. Shared kitchens and cross-contact are not covered, so no dish is ever promised to be safe.
- Allergies the data does not cover, such as sesame, block every order. That is strict on purpose.

## Simulated parts
- Restaurants, prices and delivery are simulated. No food is sent and no money is taken. Delivery takes about three minutes.
- Travel time is calculated from distance, not from live traffic.

## AI
- The free Gemini limits measured on 26 and 27 December 2026 were 15 requests a minute and 500 a day for each model. One order uses about two to four. Several people chatting at once will reach the limit. Genie then waits up to 25 seconds, uses the backup model, and after that offers a plain menu search.
- Both models use one key, so a problem with the key stops both. The menu, cart, group orders and MCP tools keep working.
- The AI is not deterministic. A request that passed can fail next time.
- A spending or time limit is caught by code in the message that adds the dish. A limit mentioned only in an earlier message depends on the AI passing it on.
- Unusual spellings of allergies in chat can be missed by the code; the AI also listens. Allergies in the profile always apply.

## Running it
- Not deployed yet. Everything so far was checked on one Windows laptop.
- The tests ran on the embedded database (PGlite), which handles one connection at a time. Races on a real PostgreSQL server have not been tested.
- On Render's free plan the service sleeps after 15 minutes without visitors, and the next visit then takes about a minute. We do not send artificial traffic to keep it awake.
- Request limits are counted in memory, so they restart with the server and are not shared between several servers.
- Group pages ask for news every 5 to 10 seconds. They stop in a hidden tab or after ten minutes without a touch, so a forgotten page does not use up the free database hours.

## Clients
- MCP Inspector, the official SDK client and an independent client without the SDK were tested. The setups for Cursor and Claude Desktop are written down but not tested.
- Guests lose their account when they log out. There is no password reset.
