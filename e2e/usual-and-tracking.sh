#!/usr/bin/env bash
# Browser test for order news pushed into the chat, an answer that survives a broken connection, and "Your usual?".
# The AI is scripted, so this tests the app and not the AI.
# Usage: npm run test:e2e -- usual

. "$(dirname "$0")/lib.sh"
ask() { $PW fill "$(ref 'textbox "Message to Genie"')" "$1" >/dev/null 2>&1; $PW click "$(ref 'button "Ask"')" >/dev/null 2>&1; }
# The browser tool's click waits until the answer has ended, so this presses the button a moment after the command returns.
begin() { $PW fill "$(ref 'textbox "Message to Genie"')" "$1" >/dev/null 2>&1; $PW eval "() => { setTimeout(() => document.querySelector('.say button').click(), 2000); }" >/dev/null 2>&1; sleep 3; }
times() { local n; n="$(snap | grep -oF "$2" | wc -l)"; if [ "$n" -eq "$3" ]; then pass "$1"; else fail "$1 (seen $n times)"; fi; }
wide() { $PW eval "() => document.documentElement.scrollWidth <= window.innerWidth" 2>&1 | grep -qw true && pass "$1" || fail "$1"; }

# 1. A new person has no usual. They order through the chat.
$PW open "$BASE" >/dev/null 2>&1; sleep 2
click 'button "Start ordering"'; sleep 1
refuse "a new person is not offered a usual" "Your usual?"
ask "Order one idli sambar"; sleep 3
click 'button "Yes, place the order"'; sleep 2
echo "PAGE_ORDER $(snap | grep -oE 'ORD_[0-9a-f]+' | head -1)"

# 2. The order moves on. The page is told, without a reload and without asking.
curl -fsS "$BASE/__e2e/polls" >/dev/null
curl -fsS "$BASE/__e2e/age/25" >/dev/null; sleep 7
expect "news of a new status appears in the chat" ": accepted."
stored drop/news '{"broken":1}' "the news connection was open and is now broken"
curl -fsS "$BASE/__e2e/age/100" >/dev/null; sleep 8
expect "after a broken connection, the missed step is told too" ": preparing."
expect "and the present one" ": out for delivery."
times "no step is told twice" ": accepted." 1
curl -fsS "$BASE/__e2e/age/60" >/dev/null; sleep 7
expect "delivery is told" ": delivered."
stored polls '{"polls":0}' "the page never had to ask for the status"
stored news '{"open":0}' "the connection ends with the delivery"
shot tracking-news

# 3. The connection breaks while Genie answers.
begin "Tell me something slow"
expect "the page says what Genie is doing" "Writing the answer"
stored drop/chat '{"broken":1}' "the connection was broken in the middle of the answer"; sleep 9
expect "the whole answer is fetched again" "The slow answer is complete."
refuse "no error is left on screen" "The connection broke"
begin "Once more, slow"
$PW reload >/dev/null 2>&1; sleep 2
expect "after a reload the open question is still there" "Once more, slow"
sleep 7
times "and its answer arrives by itself" "The slow answer is complete." 2

# 3b. Someone asks before their saved chat has loaded, as on a slow connection.
curl -fsS "$BASE/__e2e/hold" >/dev/null; $PW eval "() => { setTimeout(() => location.reload(), 300); }" >/dev/null 2>&1; sleep 2
begin "Something late"
curl -fsS "$BASE/__e2e/release" >/dev/null; sleep 4
times "the page survives, and the answer is there" "The late answer is complete." 1
expect "with the steps of the answer" "1 step Genie took"
times "the earlier chat is back as well, once" "Order one idli sambar" 1
curl -fsS "$BASE/__e2e/hold" >/dev/null; $PW eval "() => { setTimeout(() => location.reload(), 300); }" >/dev/null 2>&1; sleep 2
begin "Anything spicy"; sleep 1
curl -fsS "$BASE/__e2e/release" >/dev/null; sleep 2
times "an answer that was already complete stays, once" "Here are some spicy dishes." 1
times "and so does the earlier chat" "Order one idli sambar" 1

# 4. The usual, with its reason, from the real past order.
click 'button "Menu"'
expect "the usual is offered beside an empty cart" "Your usual?"
expect "with the real reason" "Ordered once, last on"
shot usual-desktop
click 'button "Add Idli Sambar (Regular)"'
stored orders '{"orders":1}' "adding the usual orders nothing"
$PW click "$(ref 'button "Empty cart"')" >/dev/null 2>&1; sleep 1

# 5. Phone, and the switch in the profile.
$PW resize 375 812 >/dev/null 2>&1
click 'button "Cart"'
expect "the usual is in the phone's cart" "Your usual?"
wide "no sideways scroll on a phone, cart"
shot usual-phone
$PW eval "() => document.querySelector('.to-account').click()" >/dev/null 2>&1; sleep 1
click 'checkbox "Suggest my usual dishes"'
expect "it can be switched off" "Suggestions are off"
wide "no sideways scroll on a phone, profile"
click 'button "Cart"'
refuse "switched off means gone" "Your usual?"
$PW eval "() => document.querySelector('.to-account').click()" >/dev/null 2>&1; sleep 1
click 'checkbox "Suggest my usual dishes"'
click 'button "Forget my usual dishes"'
expect "it can be cleared" "Forgotten"
click 'button "Cart"'
refuse "cleared means gone" "Your usual?"
stored orders '{"orders":1}' "the order itself is kept"

finish
