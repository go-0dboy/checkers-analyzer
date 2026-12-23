#!/usr/bin/env bash
# Android SDK platform 35, build tools 35.0.0, JDK 17+ and Python 3.11+ required.
set -euo pipefail
cd "$(dirname "$0")/.."
SDK="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-}}"
: "${SDK:?Set ANDROID_SDK_ROOT}"
: "${DENSE4:?Set DENSE4 to the pinned v0.4.1 01-endgames-4.jstb2}"
: "${APK_KEYSTORE:?Set APK_KEYSTORE to a persistent signing keystore}"
: "${APK_KEY_ALIAS:?Set APK_KEY_ALIAS}"
: "${APK_KEY_PASS:?Set APK_KEY_PASS (keystore and private key password)}"
export APK_KEY_PASS
BT="$SDK/build-tools/35.0.0"
JAR="$SDK/platforms/android-35/android.jar"
OUT="${APK_OUT:-$PWD/android/build}"
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
rm -rf "$OUT/stage" "$OUT/classes" "$OUT/dex"
mkdir -p "$OUT/stage/web" "$OUT/classes" "$OUT/dex"
python3 android/prepare_assets.py "$OUT/stage/web" "$DENSE4"
"$BT/aapt2" compile --dir android/res -o "$OUT/resources.zip"
"$BT/aapt2" link -o "$OUT/unsigned-res.apk" -I "$JAR" --manifest android/AndroidManifest.xml -A "$OUT/stage" "$OUT/resources.zip"
javac -encoding UTF-8 --release 8 -classpath "$JAR" -d "$OUT/classes" $(find android/src -name '*.java')
"$BT/d8" --min-api 26 --lib "$JAR" --output "$OUT/dex" $(find "$OUT/classes" -name '*.class')
cp "$OUT/unsigned-res.apk" "$OUT/unsigned.apk"
(cd "$OUT/dex" && zip -q "$OUT/unsigned.apk" classes.dex)
"$BT/zipalign" -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"
"$BT/apksigner" sign --ks "$APK_KEYSTORE" --ks-key-alias "$APK_KEY_ALIAS" --ks-pass env:APK_KEY_PASS --key-pass env:APK_KEY_PASS --out "$OUT/Checkers-Analyzer-0.4.1-Android-R2.apk" "$OUT/aligned.apk"
"$BT/apksigner" verify --verbose --print-certs "$OUT/Checkers-Analyzer-0.4.1-Android-R2.apk"
"$BT/zipalign" -c -p 4 "$OUT/Checkers-Analyzer-0.4.1-Android-R2.apk"
if command -v sha256sum >/dev/null; then sha256sum "$OUT/Checkers-Analyzer-0.4.1-Android-R2.apk"; else shasum -a 256 "$OUT/Checkers-Analyzer-0.4.1-Android-R2.apk"; fi
