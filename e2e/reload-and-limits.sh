#!/usr/bin/env bash
# Browser test for stated limits on every screen, one line per rule, a clean step from approval to tracking, and a chat that
# looks the same after a reload. The AI is scripted, so this tests the app and not the AI.
# Usage: npm run test:e2e -- reload

. "$(dirname "$0")/lib.sh"
ask() { $PW fill "$(ref 'textbox "Message to Genie"')" "$1" >/dev/null 2>&1; $PW click "$(ref 'button "Ask"')" >/dev/null 2>&1; sleep 2; }
# Counts elements on the page. $1 what, $2 selector, $3 text they contain, $4 how many.
count() { if $PW eval "() => 'n=' + [...document.querySelectorAll('$2')].filter((e) => e.textContent.includes('$3')).length" 2>&1 | grep -qF "n=$4\""; then pass "$1"; else fail "$1"; fi; }

# 1. A profile allergy said again in the chat is one rule, and still says where it came from.
$PW open "$BASE" >/dev/null 2>&1; sleep 2
click 'checkbox "peanut"'; click 'button "Start ordering"'; sleep 1
ask "Show me something spicy, no peanuts, my total budget is 300"
expect "the total is a rule of this order" 'button "Remove Up to ₹300 in total"'
count "the ticket lists the allergy once" ".ledger .rule.never" "No peanut" 1
expect "and says it was also said in the chat" "Also said in this chat"
count "the answer lists it once" ".reading .rule.never" "No peanut" 1
count "the answer has cards" ".line .dishes .dish" "Rated" 3

# 2. The stated total holds for a dish from a card, and for a second one.
$PW eval "() => document.querySelector('.line .dishes .add button').click()" >/dev/null 2>&1; sleep 2
expect "a card can be added" 'button "Review order"'
for _ in 1 2 3; do $PW eval "() => document.querySelector('.stepper button:last-child').click()" >/dev/null 2>&1; sleep 1; done
expect "a second one is refused" "above the ₹300 limit the user gave"

# 3. After a reload the answer looks as it did. The way out still stands, because nothing has changed.
ask "Is there a tiny price option"
expect "a dead end shows a way out" "Nothing fits every requirement"
$PW reload >/dev/null 2>&1; sleep 3
count "the cards are back" ".line .dishes .dish" "Rated" 3
count "the rules of the answer are back" ".reading .rule" "Up to ₹300 in total" 2
expect "the dead end is back" "Nothing fits every requirement"
expect "its way out can still be used" "and add it"
expect "the steps are back" "1 step Genie took"
refuse "no approval appears from nowhere" "Yes, place the order"

# 4. From approval straight to tracking.
$PW eval "() => { window.flashes = 0; new MutationObserver(() => { if (document.body.textContent.includes('Nothing to review')) window.flashes++; }).observe(document.body, { childList: true, subtree: true, characterData: true }); }" >/dev/null 2>&1
click 'button "Review order"'; sleep 2
click 'Approve and place order'; sleep 3
expect "the order is tracked" "Order placed with"
if $PW eval "() => 'n=' + window.flashes" 2>&1 | grep -qF 'n=0"'; then pass "no empty review page in between"; else fail "no empty review page in between"; fi
echo "PAGE_ORDER $(snap | grep -oE 'ORD_[0-9a-f]+' | head -1)"

# 5. News of the order survives a reload, once. The old way out is history now.
curl -fsS "$BASE/__e2e/age/25" >/dev/null; sleep 6
click 'button "Genie"'
count "news appears in the chat" ".line.news" ": accepted." 1
$PW reload >/dev/null 2>&1; sleep 3
count "after a reload the news is still there, once" ".line.news" ": accepted." 1
expect "the dead end is still readable" "Nothing fits every requirement"
refuse "but its way out can no longer be pressed" "and add it"
shot reload

# 6. Pressing a way out that names a higher number is permission for exactly that number.
ask "My total budget is 200, within 60 minutes, is there a tiny price option"
expect "the new total is a rule" 'button "Remove Up to ₹200 in total"'
count "a time that was asked for and saved is shown once in each answer" ".reading .rule" "Within 60 minutes" 2
count "the total that would change is not listed as staying" ".stays .rule" "Up to ₹200 in total" 0
$PW resize 360 780 >/dev/null 2>&1; sleep 1
if $PW eval "() => document.documentElement.scrollWidth <= window.innerWidth" 2>&1 | grep -qw true; then pass "no sideways scroll on a phone with several rules"; else fail "no sideways scroll on a phone with several rules"; fi
$PW resize 1280 800 >/dev/null 2>&1; sleep 1
click 'and add it"'
expect "it is added with permission" "with your permission"
refuse "and the old number no longer stands" 'button "Remove Up to ₹200 in total"'
expect "the new number does" 'in total"'

# 7. A total and a dish price with the same number are one line. With different numbers both are shown.
count "a dish price below the total has its own line" ".reading .rule" "Up to ₹60 a dish" 2
ask "My total budget is 60, is there a tiny price option"
count "the same number is not repeated as a dish price" ".reading .rule" "Up to ₹60 a dish" 2
count "the total is there" ".reading .rule" "Up to ₹60 in total" 1
ask "My total budget is 60. Each dish under 60 please, is there a tiny price option"
count "a dish price the person named is shown, although the number is the same" ".reading .rule" "Up to ₹60 a dish" 3
click 'button "Menu"'; sleep 1
$PW fill "$(ref 'searchbox')" "idli under 60" >/dev/null 2>&1; $PW press Enter >/dev/null 2>&1; sleep 2
count "so is one typed into the menu search" ".reading .rule" "Up to ₹60 a dish" 1

finish
