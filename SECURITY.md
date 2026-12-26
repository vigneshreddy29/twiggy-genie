# Security

What could go wrong, and what stops it. Every row is enforced by code on the server, not by the AI's instructions.

| Threat | What stops it | Test |
|---|---|---|
| The AI orders without permission | It is never given `place_order`. Code places the order only after the person's own yes to a preview that is still valid | `test/agent.test.ts`, `test/consent.test.ts` |
| An assistant invents, reuses or borrows a confirmation | Confirmations are random, belong to one user, last ten minutes and work once | `test/orders.test.ts`, `test/mcp.test.ts` |
| The price, cart or rules change after the preview | The confirmation holds a fingerprint of all of them, compared inside the order transaction | `test/consent.test.ts` |
| Many identical orders at once | A row lock and a unique database column allow one | `test/orders.test.ts`, `test/twice.test.ts` |
| A dish the person must not eat | Diet and allergies are checked on search, cart, preview and order. Unknown means no | `test/safety.test.ts`, `test/chaos.test.ts` |
| An assistant removes an allergy or edits the profile | Those addresses accept only the person's browser login | `test/accounts.test.ts` |
| An assistant says "yes" in Genie's chat | The chat accepts only the person's browser login | `test/provenance.test.ts` |
| One user reads another's cart, orders or receipts | Every query is limited to the signed-in user. Someone else's id looks like one that does not exist | `test/accounts.test.ts`, `test/tracking.test.ts` |
| Instructions hidden in restaurant text | Only the known harmless sentence is passed on. Anything else is withheld | `test/mcp.test.ts`, `test/lab.test.ts` |
| Flooding | Limits per user and per address; request bodies up to 100 kB; limits on AI steps, tool calls and time per message | `test/protocol.test.ts` |

## Accounts and secrets

- Passwords are stored as salted scrypt hashes, tokens as SHA-256 hashes. A copy of the database does not contain a usable login.
- The login cookie cannot be read by scripts, is not sent by other sites' forms and, in production, travels only over HTTPS.
- Token lifetimes: browser 14 days, assistant 60 days, evaluator 7 days, Genie 10 minutes and deleted after each message.
- The AI key and database address exist only in `.env` or the host's settings. `.env` is ignored by Git. The browser never receives them.
- Log lines hold no message text, address, allergy, token or user id.

## What this does not prove

- A login proves whose account it is, not that a human is typing.
- For an outside assistant, the server cannot see whether the person really said yes. Such orders are recorded as `reported_by_outside_assistant`.
- The receipt's checksum shows accidental or careless changes. Someone who controls the database could rewrite both.
- No outside security review has been done.
