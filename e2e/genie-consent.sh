#!/usr/bin/env bash
# Browser test for consent in Genie: a taste is remembered, a preview waits, an outside assistant cannot say yes, the person can.
# The AI is scripted, so this tests the app and not the AI.
# Usage: npm run test:e2e

. "$(dirname "$0")/lib.sh"

say() {
  local r; r="$(ref 'textbox "Message to Genie"')"
  if [ -z "$r" ]; then fail "no message box"; return 1; fi
  $PW fill "$r" "$1" >/dev/null 2>&1 || { fail "could not type"; return 1; }
  click 'button "Ask"'
  sleep 2
}

# 1. A taste becomes a preference that the person can see and remove.
$PW open "$BASE" >/dev/null 2>&1; sleep 2
click 'button "Start ordering"'
sleep 2
say "Show me something spicy"
expect "the taste is listed as a preference" "Preferences for this order"
expect "the person can remove it" 'button "Remove Spicy"'
stored preference '{"level":"preference","value":"spicy"}' "it is saved as a preference"

$PW resize 360 780 >/dev/null 2>&1
expect "on a phone the current rules are shown by the message box" 'list "Your current rules"'
$PW eval "() => document.documentElement.scrollWidth <= window.innerWidth" 2>&1 | grep -qw true && pass "no sideways scroll on a phone, chat" || fail "no sideways scroll on a phone, chat"
shot genie-phone
$PW resize 1280 800 >/dev/null 2>&1

# 2. Genie shows a preview and waits.
say "Order one idli sambar"
expect "Genie asks for approval" 'button "Yes, place the order"'
stored orders '{"orders":0}' "nothing is ordered before the yes"
shot genie-waiting

# 3. An outside assistant holding a real token for this same person tries to say the yes.
stored assistant-yes '{"status":403,"code":"PERSON_ONLY","orders":0}' "an assistant's yes is refused and orders nothing"

# 4. The person's own yes places exactly one order.
click 'button "Yes, place the order"'
sleep 2
expect "Genie confirms the order" "Order placed"
stored orders '{"orders":1}' "exactly one order is saved"
echo "PAGE_ORDER $(snap | grep -oE 'ORD_[0-9a-f]+' | head -1)"
shot genie-placed

finish
