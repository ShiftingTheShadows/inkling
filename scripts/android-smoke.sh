#!/usr/bin/env bash
# Run by the Android build workflow against a booted emulator.
set -uo pipefail
pkg=app.inkling.android
fail() {
  echo "✗ $*"
  adb logcat -d | grep -iE "inkling|RustStdoutStderr|AndroidRuntime|FATAL|DEBUG|chromium" | tail -150
  exit 1
}

adb install "$1"/*.apk || fail "install failed"
adb logcat -c
adb shell am start -W -n "$pkg/.MainActivity" || fail "could not start"
sleep 60
adb shell pidof "$pkg" >/dev/null || fail "the app is not running"
echo "✓ installed and still running after a minute"

adb forward tcp:47831 tcp:47831
url=http://127.0.0.1:47831
curl -sf -m 30 "$url/" | grep -q hmm-app.js || fail "the app did not serve its page"
echo "✓ local server serves the app"

# A made-up key: Anthropic refusing it proves the proxy reaches Anthropic.
code=$(curl -s -m 60 -o proxy.txt -w '%{http_code}' -X POST "$url/api/anthropic" \
  -H 'content-type: application/json' -d '{"apiKey":"not-a-key","messages":[{"role":"user","content":"hi"}]}')
echo "Claude proxy: HTTP $code $(head -c 200 proxy.txt)"
[ "$code" = 401 ] || fail "Claude proxy did not reach Anthropic"
echo "Search: $(curl -s -m 60 -X POST "$url/api/search" -H 'content-type: application/json' -d '{"query":"android","provider":"duckduckgo"}' | head -c 300)"

echo "--- on screen ---"
# The first dump switches accessibility on; the WebView fills in after that.
adb shell uiautomator dump /sdcard/ui.xml >/dev/null; sleep 10
adb shell uiautomator dump /sdcard/ui.xml >/dev/null
screen=$(adb shell cat /sdcard/ui.xml | grep -oE '(text|content-desc)="[^"]+"' | head -40)
echo "${screen:-(no text exposed)}"
echo "--- app log ---"
adb logcat -d | grep -E "RustStdoutStderr|AndroidRuntime|Tauri|CONSOLE" | grep -v s_glBindAttribLocation | head -60
if adb logcat -d | grep -A15 "FATAL EXCEPTION" | grep -q "$pkg"; then fail "crash in the log"; fi
exit 0
