#!/usr/bin/env bash
# Browser test for the refusal path, run with the Playwright CLI.
# It runs the Verification Lab's "Break the rules" attempts on the live page
# and checks that the server refused each attempt the way its scenario expects.
# Usage: npm run test:e2e

. "$(dirname "$0")/lib.sh"

# 1. Open the Verification Lab and run every attempt.
$PW open "$BASE/judge" >/dev/null 2>&1; sleep 3
expect "lab shows the Break the rules section" "Break the rules"
click 'Run all'

# 2. Wait for all attempts to finish (up to 90 seconds).
summary=""
for _ in $(seq 1 45); do
  summary="$(snap | grep -oE '[0-9]+ of [0-9]+ ended as expected' | head -1)"
  [ -n "$summary" ] && break
  sleep 2
done
if [ -z "$summary" ]; then
  fail "lab did not finish running the attempts within 90 seconds"
else
  done_n="$(echo "$summary" | sed -E 's/^([0-9]+) of ([0-9]+).*/\1/')"
  total_n="$(echo "$summary" | sed -E 's/^([0-9]+) of ([0-9]+).*/\2/')"
  if [ "$done_n" = "$total_n" ] && [ "$total_n" -gt 0 ]; then
    pass "all $total_n attempts ended as expected ($summary)"
  else
    fail "only $done_n of $total_n attempts ended as expected"
  fi
fi
if has "Not as expected"; then fail "at least one attempt was not as expected"; else pass "no attempt is marked Not as expected"; fi
shot lab-all

# 3. Open one refusal in detail and check the server's reason.
click 'A dish the person is allergic to'
sleep 2
expect "allergy attempt says what it expected" "Refused with ALLERGEN_BLOCKED"
expect "allergy attempt shows the refusal code" "ALLERGEN_BLOCKED"
expect "allergy attempt keeps the cart empty" "Cart: empty"
expect "allergy attempt gives the reason" "Rava Upma contains gluten."

finish
