#!/usr/bin/env bash
# Browser test for the main ordering path, run with the Playwright CLI.
# It checks what a person sees: allergy refusal, add to cart, review, approve, status.
# Usage: npm run test:e2e

. "$(dirname "$0")/lib.sh"

# 1. Landing page renders and offers the ordering entry point.
$PW open "$BASE" >/dev/null 2>&1; sleep 2
expect "landing shows the headline" "Order food by asking"
expect "landing shows Start ordering" "Start ordering"

# 2. Allergy rule set on the landing page is respected in the menu.
click 'checkbox "peanut"'
expect "peanut allergy ticked" '[checked]'
click 'button "Start ordering"'
sleep 2
click 'button "Menu"'
sleep 2
refuse "menu hides peanut dish Dabeli" "Dabeli (Large)"
expect "menu still shows a safe dish" "Pani Puri (Special)"
shot menu

# 3. Add a safe dish and review it.
click 'button "Add Pani Puri (Special)"'
expect "cart shows the dish" "Remove Pani Puri (Special)"
click 'button "Review order"'
sleep 3
expect "review shows the total" "Approve and place order"
expect "review shows the allergy check" "Compatible with the data"
shot review

# 4. Approve: the order is placed exactly once.
stored orders '{"orders":0}' "nothing is ordered before approval"
click 'Approve and place order'
sleep 3
expect "status page says the order is placed" "Order placed with"
expect "status shows an order id" "ORD_"
expect "status shows the Approved decision" "Approved"
stored orders '{"orders":1}' "exactly one order is saved"
echo "PAGE_ORDER $(snap | grep -oE 'ORD_[0-9a-f]+' | head -1)"
shot placed

finish
