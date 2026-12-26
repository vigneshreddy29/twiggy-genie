# How choices, receipts and group orders work

## Ranking and recovery

Allergies, diet, city, opening hours and stated limits decide which dishes are allowed. Only then are the allowed dishes put in order, by price, time and rating with published weights (`src/ranking.ts`). A preference can change the order, never what is allowed.

A taste said in Genie or searched on the website (spicy, mild, cheapest, fastest, best rated) is kept as a `preference` until the order is placed or the person removes it. It never cancels an approval. Searches by outside assistants neither save nor use one.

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
3. The host may choose a restaurant. Everyone can then pick up to 5 dishes of their own there, each checked against that person's own rules. If the host leaves the restaurant open, the server chooses it.
4. The host asks for a proposal. Chosen dishes are kept exactly. Whoever chose nothing gets one dish chosen for them, within what is left of the budget.
5. The host reviews it, sees the preview and confirms, like any other order.

**How dishes are chosen.** For each person, only dishes that match that person's rules are considered. A shared dish must match everyone's rules. Among the combinations within the budget, the best total fit wins (rating, and spice level for people who said spicy or mild), then the lower price, the shorter time and the lower id. The same group always gets the same answer, and the search is bounded by people, dishes and budget. The tests compare it with trying every combination.

**If it is impossible**, the server names who or what is in the way and offers a larger budget or a longer time that it has checked will work. It changes nothing by itself and never leaves anyone out.

**If anyone joins, leaves, edits or changes a dish**, the old proposal and its confirmation stop working and the host must review again.

**If someone adds an allergy later**, it always saves. Dishes they chose earlier that break it are removed, and they are told. Changing the restaurant clears everyone's chosen dishes.

**The link** works for 24 hours. The host can stop new people joining without closing the group; people already in can still change their own entry. After it expires nobody can join or edit, but the host can still finish the order.

**Privacy.** Everyone in the group sees names and chosen dishes. The host sees that a person has allergies, not which ones. If someone cannot be served, the host learns that person's name but not the reason. A host could still guess something from the dishes chosen.

**Limits.** At most 10 people, 3 portions each, one restaurant per order. Only the signed-in host can run a group; an outside assistant can see the group cart and preview it.

## Hinglish

Code recognises common Hindi words in Latin letters for allergies, diet, spending limits, spice, ordering and consent. "Haan, lekin..." is not a yes. "Do" can mean two, so "haan do" and "do kar do" are never taken as consent to the old quantity. Unusual spellings may still be missed by code; the AI also listens for them, and the profile's own allergies always apply.

## Your usual, and order news

"Your usual?" is counted from the person's own delivered orders each time it is shown. No separate profile of tastes is stored. Cancelled orders, orders still on the way and group orders do not count. Every dish passes the same checks as a search, so a new allergy, diet, city or limit removes it. It never adds a rule, changes the cart or orders. The person can switch it off or clear it in the profile; clearing keeps the orders and receipts. Outside assistants cannot read it.

Order news uses server-sent events at `/api/orders/events`, for the signed-in person only. Each event has the id `order:status`. After a break the browser sends the last id it saw, and the server sends what was missed, in order. The connection ends when the order is delivered or cancelled, or when the person logs out. The steps follow the clock, so the server sleeps until the next one is due. It also looks every five seconds, to notice a cancellation made elsewhere.
