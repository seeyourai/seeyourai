#!/usr/bin/env bash
# Offer an APK on your own dashboard, so the app updates itself from it and More shows a download link:
#   ./publish-local.sh <apk> <seeyourai home>/android [versionCode versionName]
# <apk> is usually the shrunk build a release ships, androidApp/build/outputs/apk/release/androidApp-release.apk
# (./gradlew :androidApp:assembleRelease); a debug build works too (same key, so either updates the other).
# versionCode and versionName are read from the APK with aapt2 (Android SDK build-tools) when it is
# found; otherwise give them. Writes <dir>/seeyourai-<versionName>.apk and <dir>/latest.json.
set -euo pipefail
apk=${1:?usage: publish-local.sh <apk> <dir> [versionCode versionName]}
dir=${2:?usage: publish-local.sh <apk> <dir> [versionCode versionName]}
code=${3:-}; name=${4:-}
aapt2=$(command -v aapt2 || ls "${ANDROID_HOME:-$HOME/Library/Android/sdk}"/build-tools/*/aapt2 2>/dev/null | tail -n 1 || true)
if [ -z "$code" ] && [ -n "$aapt2" ]; then
  badge=$("$aapt2" dump badging "$apk" | awk 'NR == 1')
  code=$(printf '%s' "$badge" | sed -n "s/.*versionCode='\([0-9]*\)'.*/\1/p")
  name=$(printf '%s' "$badge" | sed -n "s/.*versionName='\([^']*\)'.*/\1/p")
fi
[[ "$code" =~ ^[0-9]+$ && "$name" =~ ^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$ ]] || { echo "need versionCode and a versionName of up to 64 letters, digits, . _ + - (no aapt2 found?)" >&2; exit 1; }
# The file name allows only letters, digits, . _ - (so 0.4.1+pr12 is stored as seeyourai-0.4.1-pr12.apk); versionName stays as it is.
file="seeyourai-$(printf '%s' "$name" | tr -c 'A-Za-z0-9._-' '-').apk"
mkdir -p "$dir"
cp "$apk" "$dir/$file.tmp" && mv "$dir/$file.tmp" "$dir/$file"
sha=$(shasum -a 256 "$dir/$file" | cut -d' ' -f1)
size=$(wc -c < "$dir/$file" | tr -d ' ')
printf '{"versionCode":%s,"versionName":"%s","sha256":"%s","size":%s,"file":"%s"}\n' "$code" "$name" "$sha" "$size" "$file" > "$dir/latest.json.tmp"
mv "$dir/latest.json.tmp" "$dir/latest.json"
echo "offered $file (versionCode $code, $size bytes) in $dir"
