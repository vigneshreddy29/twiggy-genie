#!/usr/bin/env bash
# Browser test for a group order with the shared link, in two separate browsers: the host's and a friend's.
# Usage: npm run test:e2e -- group

. "$(dirname "$0")/lib.sh"
HOST="$PLAYWRIGHT_CLI_SESSION"; FRIEND="$HOST-friend"
as() { export PLAYWRIGHT_CLI_SESSION="$1"; }
cleanup() { for s in "$HOST" "$FRIEND"; do as "$s"; $PW close >/dev/null 2>&1; done; }
fill() { local r; r="$(ref "$1")"; if [ -z "$r" ]; then fail "fill: no element matching '$1'"; else $PW fill "$r" "$2" >/dev/null 2>&1; fi; }
wide() { $PW eval "() => document.documentElement.scrollWidth <= window.innerWidth" 2>&1 | grep -qw true && pass "$1" || fail "$1"; }

# 1. The host creates a group and chooses a restaurant.
$PW open "$BASE" >/dev/null 2>&1; sleep 2
click 'button "Start ordering"'; sleep 1
click 'button "Group"'
click 'button "Create group"'
expect "the host gets a link" "Send this link to your group"
LINK="$($PW eval "() => document.querySelector('#link').value" 2>&1 | grep -oE 'http[^" ]+/join/[A-Za-z0-9_-]+' | head -1)"
if [ -n "$LINK" ]; then pass "the link is on the page"; else fail "no link on the page"; finish; fi
$PW select "$(ref 'combobox "Restaurant"')" R001 >/dev/null 2>&1; sleep 1
expect "the host can let everyone choose" "Everyone can now choose their own dishes"

# 2. A friend opens the link in another browser, with an allergy, and chooses a dish.
as "$FRIEND"
$PW open "$LINK" >/dev/null 2>&1; sleep 2
$PW resize 375 812 >/dev/null 2>&1
refuse "the friend is not in the host's account" 'button "Receipts"'
fill 'textbox "Your name"' "Bala"
click 'checkbox "gluten"'
click 'button "Join the group"'; sleep 1
expect "the friend sees the menu" "Your dishes from Chaat Hub 1"
expect "a dish with the friend's allergen says why not" "Rava Upma contains gluten."
refuse "a dish with the friend's allergen cannot be chosen" 'button "Choose Rava Upma"'
click 'button "Choose Idli Sambar"'
click 'button "One more Idli Sambar"'
expect "the friend's choice is saved" "You chose 2 × Idli Sambar"
wide "no sideways scroll on a phone, friend"
shot group-friend

# 3. The host sees it, chooses nothing for themselves, and reviews.
as "$HOST"; sleep 5
expect "the host sees the friend's dishes" "2 × Idli Sambar"
expect "the host is told about allergies, not which" "has allergies"
refuse "the host is not told which allergy" "no gluten"
shot group-host
hide() { $PW eval "() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => '$1' }); document.dispatchEvent(new Event('visibilitychange')); }" >/dev/null 2>&1; }
for s in "$HOST" "$FRIEND"; do as "$s"; hide hidden; done
sleep 1; curl -fsS "$BASE/__e2e/group-polls" >/dev/null; sleep 12
stored group-polls '{"polls":0}' "pages nobody is looking at ask nothing, so the database can rest"
hide visible; as "$HOST"; hide visible; sleep 2
if [ "$(curl -fsS "$BASE/__e2e/group-polls")" != '{"polls":0}' ]; then pass "they catch up as soon as someone looks"; else fail "they catch up as soon as someone looks"; fi
click 'button "Review the group order"'; sleep 3
expect "the review shows who gets what" "Who gets what"
expect "the friend's dish is in the review" "2 × Idli Sambar"
stored orders '{"orders":0}' "nothing is ordered before approval"

# 4. The friend changes their mind: the host's review must stop working.
as "$FRIEND"
click 'button "One less Idli Sambar"'
expect "the friend's change is saved" "You chose 1 × Idli Sambar"
as "$HOST"
click 'Approve and place order'; sleep 2
stored orders '{"orders":0}' "the old approval orders nothing"
expect "the old review says it is no longer valid" "No longer valid"
shot group-stale
click 'button "Group"'; sleep 1
click 'button "Review the group order"'; sleep 3
expect "the new review shows the change" "1 × Idli Sambar"
$PW resize 375 812 >/dev/null 2>&1
wide "no sideways scroll on a phone, host"
shot group-review
click 'Approve and place order'; sleep 3
expect "the order is placed" "Order placed with"
stored orders '{"orders":1}' "exactly one order is saved"
echo "PAGE_ORDER $(snap | grep -oE 'ORD_[0-9a-f]+' | head -1)"

# 5. The friend learns that it was placed, and the link is finished.
as "$FRIEND"; sleep 10
expect "the friend sees that it was placed" "This order has been placed"
finish
