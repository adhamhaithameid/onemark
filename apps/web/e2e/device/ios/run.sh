#!/usr/bin/env bash
# Exports a note in the real iOS app on a new simulator, then looks at the
# files that the system holds.
#
#   apps/web/e2e/device/ios/run.sh <OneMark.app>
#
# Needs Xcode with an iOS simulator, and xcodegen.
set -euo pipefail
app=$(cd "$1" && pwd)
cd "$(dirname "$0")"
report=../../../../../device-report
mkdir -p "$report/seen"
report=$(cd "$report" && pwd)

# A new phone does not run on an old system: take one that the system names.
read -r runtime kind < <(xcrun simctl list runtimes available -j | jq -r '
  [.runtimes[] | select(.platform == "iOS")]
  | max_by(.version | split(".") | map(tonumber))
  | [.identifier, (first(.supportedDeviceTypes[] | select(.productFamily == "iPhone")) | .identifier)]
  | @tsv')
phone=$(xcrun simctl create OneMark-export "$kind" "$runtime")
trap 'xcrun simctl shutdown "$phone" || true; xcrun simctl delete "$phone" || true' EXIT
echo "$kind on $runtime"
xcrun simctl bootstatus "$phone" -b
xcrun simctl install "$phone" "$app"
# The first start on a new simulator can take longer than the test waits.
xcrun simctl launch --stdout="$report/seen/app.log" --stderr="$report/seen/app.log" "$phone" com.adhamhaithameid.onemark

xcodegen generate --quiet
xcode() {
  xcodebuild "$@" -project DeviceTests.xcodeproj -scheme DeviceTests -destination "id=$phone" -derivedDataPath "$report/build"
}
xcode build-for-testing

# A new simulator works on its own files for many minutes: on the 3 processors
# of CI the load starts near 600 and is 90 after 6 minutes. Until it is calm it
# loses taps and hides messages. After 15 minutes the test starts anyway.
calm=$((2 * $(sysctl -n hw.ncpu)))
for _ in $(seq 90); do
  busy=$(sysctl -n vm.loadavg | awk '{ print $2 }')
  echo "load $busy, calm below $calm"
  if awk -v busy="$busy" -v calm="$calm" 'BEGIN { exit !(busy < calm) }'; then break; fi
  sleep 10
done
if ! xcode test-without-building -resultBundlePath "$report/result.xcresult"; then
  # What the screen showed and what the app said: small, and enough to start.
  xcrun xcresulttool export attachments --path "$report/result.xcresult" --output-path "$report/seen/screen" || true
  cat "$report/seen/app.log"
  exit 1
fi

files=$HOME/Library/Developer/CoreSimulator/Devices/$phone/data/Containers
page=$(find "$files" -name Welcome.html)
word=$(find "$files" -name Welcome.docx)
book=$(find "$files" -name Welcome.epub)
waiting=$(find "$files" -name .onemark-export)
printf 'page: %s\nword: %s\n' "$page" "$word"
grep -q 'Welcome to OneMark' "$page"
grep -q '</html>' "$page"
unzip -p "$word" word/document.xml | grep -q 'Welcome to OneMark'
[ -z "$book" ] || { echo "a cancelled export left $book"; exit 1; }
[ -z "$waiting" ] || { echo "the waiting file is still there: $waiting"; exit 1; }
echo 'iOS: saved a web page and a Word file, and cancelled a book.'
