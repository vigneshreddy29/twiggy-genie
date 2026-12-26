# Shared by the browser scripts. They run only through "npm run test:e2e", which starts a private app on an empty in-memory database.
set -u
if [ -z "${BASE:-}" ] || [ -z "${E2E_RUN:-}" ] || [ -z "${SHOTS:-}" ]; then
  echo "Run this with: npm run test:e2e"; exit 2
fi
# The normal app has no such address, so a development or live site can never be the target.
if ! curl -fsS "$BASE/__e2e" 2>/dev/null | grep -qF "\"run\":\"$E2E_RUN\""; then
  echo "REFUSED  $BASE is not the private test server of this run."; exit 2
fi

PW="playwright-cli"
fails=0
pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; fails=$((fails + 1)); }

snap() { $PW snapshot 2>&1 | sed -n '/### Snapshot/,$p'; }
# Ref of the first snapshot line containing the given text.
ref() { snap | grep -F "$1" | head -1 | sed -E 's/.*ref=((f[0-9]+)?e[0-9]+).*/\1/'; }
# Click the first element whose line contains the text; fail the test if it is absent.
click() {
  local r; r="$(ref "$1")"
  if [ -z "$r" ]; then fail "click: no element matching '$1'"; return 1; fi
  $PW click "$r" >/dev/null 2>&1 || { fail "click failed: '$1'"; return 1; }
  sleep 1
}
has() { snap | grep -qF "$1"; }
expect() { if has "$2"; then pass "$1"; else fail "$1 (missing: $2)"; fi; }
refuse() { if has "$2"; then fail "$1 (should not appear: $2)"; else pass "$1"; fi; }
shot() { $PW screenshot --filename="$SHOTS/$1.png" >/dev/null 2>&1; }
# Read from the database by the test server, not from the page. $1 is the exact JSON expected.
stored() { local now; now="$(curl -fsS "$BASE/__e2e/$1")"; if [ "$now" = "$2" ]; then pass "$3"; else fail "$3 (database: $now)"; fi; }

cleanup() { $PW close >/dev/null 2>&1; }
trap cleanup EXIT
finish() {
  if [ "$fails" -eq 0 ]; then echo "All checks passed."; exit 0; fi
  echo "$fails check(s) failed. Screenshots: $SHOTS"; exit 1
}
