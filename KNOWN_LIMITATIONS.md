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
- The AI sometimes puts `**` around dish names, and the chat shows these marks as plain text. The dish cards and prices below the text come from code and are not affected.
- Code, not the AI, reads a total budget or a delivery time from every chat message and holds it until the order is placed or the person changes it. It knows common English and Hinglish phrasings with digits. "Three hundred rupees" in words still depends on the AI passing it on.
- "Dosa under 200", said while only looking, is read as the price of one dish, and the screen says "a dish". Say "budget" or "total" to limit the whole order.
- "Each dish under 200" is held by code in the chat, together with any total. It is not a filter on the menu page, and a dish the person adds there by hand is their own choice; the total still holds for it.
- A host's own limit for this order also applies to their group order when it is lower than the group's budget. The refusal says so.
- "Breakfast", "lunch" and "dinner" only change the order of results: common breakfast dishes first, desserts last. The official data has no meal times, so our short list of breakfast dishes is a judgement.
- In a Hinglish chat the preview, the confirmation and the other sentences written by code are in Hinglish. The AI's own sentences sometimes still come out in English, and the reason for a refusal, the buttons and the receipts always are.
- The free AI models can both be at their limit at the same moment. Genie then says so and does a plain menu search, which cannot fill the cart. In one test run on 27 December this stopped 3 of 28 conversations.
- A diet said in the chat ("I am vegetarian") holds for that order. To keep it, set it in the profile. Allergies stay until they are removed.
- Unusual spellings of allergies in chat can be missed by the code; the AI also listens. Allergies in the profile always apply.

## Running it
- The live site was checked from one laptop in India, with phone-size screens but not on a real phone, and from one network only.
- It runs on a small free server (0.2 shared CPU, 512 MB) and has been tested with a few visitors at once, not under heavy load.
- The spare copy on Render sleeps after 15 minutes without visitors, and its next visit starts slowly with an error page. We do not send artificial traffic to keep it awake. Both copies use the same AI key, so they share its limits.
- Request limits are counted in memory, so they restart with the server and are not shared between several servers.
- Group pages ask for news every 5 to 10 seconds. They stop in a hidden tab or after ten minutes without a touch, so a forgotten page does not use up the free database hours.

## Clients
- MCP Inspector, the official SDK client and an independent client without the SDK were tested. The setups for Cursor and Claude Desktop are written down but not tested.
- Guests lose their account when they log out. There is no password reset.
