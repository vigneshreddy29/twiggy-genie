# How choices, receipts and group orders work

## Ranking and recovery

Allergies, diet, city, opening hours and stated limits decide which dishes are allowed. Only then are the allowed dishes put in order, by price, time and rating with published weights (`src/ranking.ts`). A preference can change the order, never what is allowed.

When nothing fits, the server lists the smallest single changes that would work, for example ₹20 more. It never suggests relaxing an allergy or a diet.

## Decision receipts

Every preview, order, cancellation and refusal saves a receipt: the cart, the rules in force, each rule's result with the data field behind it, prices, versions, consent and limitations.

- `outcome` is what happened at that moment and never changes. `now` is worked out when the receipt is read: a preview becomes `stale` after any change, then `expired` or `ordered`.
- Only the owner can read a receipt, at `GET /api/receipts` and `GET /api/receipts/:id`. Someone else's receipt looks the same as one that does not exist.
- The confirmation id, tokens and address are never in a receipt.
- `digest` finds accidental changes. Anyone could recompute it, so it does not prove who wrote the receipt.
- An allergen the data does not cover is shown as `unverified`, never as passed.
- The newest 50 refusals are kept for each user.

## Group orders

1. The host creates a group with a budget, and optionally a time limit and one dish to share.
2. People open the link and add a name, diet, allergies, and spicy or mild. They need no account. A private key lets each person change only their own entry.
3. The host asks for a proposal. The server picks one restaurant and one dish for each person.
4. The host reviews it, sees the preview and confirms, like any other order.

**How dishes are chosen.** For each person, only dishes that match that person's rules are considered. A shared dish must match everyone's rules. Among the combinations within the budget, the best total fit wins (rating, and spice level for people who said spicy or mild), then the lower price, the shorter time and the lower id. The same group always gets the same answer, and the search is bounded by people, dishes and budget. The tests compare it with trying every combination.

**If it is impossible**, the server names who or what is in the way and offers a larger budget or a longer time that it has checked will work. It changes nothing by itself and never leaves anyone out.

**If anyone joins, leaves or edits**, the old proposal and its confirmation stop working and the host must review again.

**Privacy.** The host sees that a person has allergies, not which ones. If someone cannot be served, the host learns that person's name but not the reason. A host could still guess something from the dishes chosen.

**Limits.** At most 10 people, 3 portions each, one restaurant per order. Only the signed-in host can run a group; an outside assistant can see the group cart and preview it.

## Hinglish

Code recognises common Hindi words in Latin letters for allergies, diet, spending limits, spice, ordering and consent. "Haan, lekin..." is not a yes. "Do" can mean two, so "haan do" and "do kar do" are never taken as consent to the old quantity. Unusual spellings may still be missed by code; the AI also listens for them, and the profile's own allergies always apply.
