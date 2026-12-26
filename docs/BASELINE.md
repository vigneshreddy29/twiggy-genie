# Baseline and defect register

## Baseline before the master plan (gate G0)

| Item | Value |
|---|---|
| Date | 26 December 2026, 17:37 IST |
| Commit | `3efcec4`, fresh clone, `npm ci` from the lockfile |
| Environment | Windows 11, Node 26.15.1, npm 11.21.3, embedded PostgreSQL (PGlite) |
| Types | 0 errors |
| Tests | 80 run, 80 passed, 0 failed, 0 skipped |
| By file | agent 13, mcp 21, orders 16, safety 10, quality 11, judge 8, chaos 1 |
| Not covered then | A real PostgreSQL server, a real AI model, an outside MCP client, any deployment |

## Defects found by auditing the code against the plan

All 16 were reproduced on `3efcec4` before anything was changed, although every test passed.

| Id | Task | What happened | Observed | Fixed in |
|---|---|---|---|---|
| DF-01 | M-04, L-03 | An assistant's MCP token could edit the profile through REST | Peanut allergy removed | open |
| DF-02 | A-01 | An assistant's token could create more tokens for itself | HTTP 200 | open |
| DF-03 | L-03 | An assistant's token could forget a spoken allergy with `DELETE /api/cart` | List emptied | open |
| DF-04 | A-04 | Editing the profile without sending allergies erased them | List emptied | open |
| DF-05 | M-04 | REST search ignored an allergy said earlier; MCP search did not | 7 nut dishes returned | open |
| DF-06 | O-03 | An allergy saved while an order was being placed was missed, because the order used the profile read at login | Order placed | open |
| DF-07 | L-03 | A spoken allergy was forgotten once an order was placed | Nut dish added | open |
| DF-08 | L-03 | A ₹300 limit was lost if the first request was refused | ₹343 cart | open |
| DF-09 | L-03 | A ₹300 limit was lost when the assistant started a new cart | ₹343 cart | open |
| DF-10 | S-02 | A sesame allergy, which the data cannot check, was forgotten after one refusal | Dish added | open |
| DF-11 | C-06 | Editing a cart and undoing the edit revived the old confirmation | Order placed | open |
| DF-12 | C-01 | A contradictory filter (spice at least 5 and at most 1) returned an unexplained empty list | 0 results | open |
| DF-13 | A-04 | A delivery point in London was accepted for Bengaluru | Accepted | open |
| DF-14 | S-01 | For a fish allergy, meat dishes were allowed because "fish" was not in their name | Allowed | open |
| DF-15 | S-03 | "Order it, no nuts please": if the AI went straight to preview, the allergy was missed | Unsafe preview | open |
| DF-16 | AI-04 | If the reply was lost after an order was saved, the user was told nothing was ordered | False message | open |
