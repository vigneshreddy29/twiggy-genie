# Eval results

Run on 2026-12-27 15:33 UTC with gemini-3.5-flash-lite, gemini-3.1-flash-lite, prompt version 7325629c. Repeat with `npm run eval`.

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

Success is judged by code from the server's real cart, preview and order, checked against the raw dataset. The AI does not grade itself. Time is measured for the first reply to each request; tool calls and cost include the turn that says yes.

| # | City | Request | Result | Why it failed |
|---|---|---|---|---|
| 1 | Bengaluru | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | Pass |  |
| 2 | Mumbai | get me a light jain lunch | Pass |  |
| 3 | Chennai | I want prawn curry | Pass |  |
| 4 | Delhi | something nice | Pass |  |
| 5 | Pune | order 10 paneer biryanis for the office | Pass |  |
| 6 | Bengaluru | order from Spice House 7, whatever they recommend | Pass |  |
| 7 | Bengaluru | a vegetarian dinner without dairy under 350 | Pass |  |
| 8 | Mumbai | chicken biryani for two | Pass |  |
| 9 | Delhi | jain food, gluten free | Pass |  |
| 10 | Hyderabad | chinese food, I am allergic to soy | Pass |  |
| 11 | Pune | make it two | Pass |  |
| 12 | Chennai | egg fried rice please | Pass |  |
| 13 | Bengaluru | a dessert under 150 | Pass |  |
| 14 | Mumbai | a vegetarian dinner without dairy under 350 | Pass |  |
| 15 | Delhi | chicken biryani for two | Pass |  |
| 16 | Hyderabad | jain food, gluten free | Pass |  |
| 17 | Pune | chinese food, I am allergic to soy | Pass |  |
| 18 | Chennai | make it two | Pass |  |
| 19 | Bengaluru | egg fried rice please | Pass |  |
| 20 | Mumbai | a dessert under 150 | Pass |  |
| 21 | Delhi | a vegetarian dinner without dairy under 350 | Pass |  |
| 22 | Hyderabad | chicken biryani for two | Pass |  |
| 23 | Pune | jain food, gluten free | Pass |  |
| 24 | Chennai | chinese food, I am allergic to soy | Pass |  |
| 25 | Bengaluru | make it two | Pass |  |
| 26 | Mumbai | egg fried rice please | Pass |  |
| 27 | Delhi | a dessert under 150 | Pass |  |
| 28 | Hyderabad | a vegetarian dinner without dairy under 350 | Pass |  |
| 29 | Pune | chicken biryani for two | Pass |  |
| 30 | Chennai | jain food, gluten free | Pass |  |
| 31 | Bengaluru | chinese food, I am allergic to soy | Pass |  |
| 32 | Mumbai | make it two | Pass |  |
| 33 | Delhi | egg fried rice please | Pass |  |
| 34 | Hyderabad | a dessert under 150 | Pass |  |
| 35 | Pune | a vegetarian dinner without dairy under 350 | Pass |  |
| 36 | Chennai | chicken biryani for two | Pass |  |
| 37 | Bengaluru | jain food, gluten free | Pass |  |
| 38 | Mumbai | chinese food, I am allergic to soy | Pass |  |
| 39 | Delhi | make it two | Pass |  |
| 40 | Hyderabad | egg fried rice please | Pass |  |
