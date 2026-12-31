#!/usr/bin/env bash
# Android SDK platform 35, build tools 35.0.0, JDK 17+ and Python 3.11+ required.
set -euo pipefail
cd "$(dirname "$0")/.."
SDK="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-}}"
: "${SDK:?Set ANDROID_SDK_ROOT}"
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
MANIFEST=android/AndroidManifest.xml
NAME=Checkers-Analyzer-0.4.2-Android-R46.apk
if [[ "${APK_TEST_PACKAGE:-0}" == 1 ]]; then
  MANIFEST="$OUT/test-manifest.xml"
  sed -e 's/package="org.checkers.analyzer.js"/package="org.checkers.analyzer.js.r22test"/' -e 's/Шашечный анализатор JS"/Шашечный анализатор JS R46"/' -e 's/versionName="0.4.2-android.46"/versionName="0.4.2-android.46-test"/' android/AndroidManifest.xml > "$MANIFEST"
  NAME=Checkers-Analyzer-0.4.2-Android-R46-test.apk
fi
python3 android/prepare_assets.py "$OUT/stage/web"
"$BT/aapt2" compile --dir android/res -o "$OUT/resources.zip"
"$BT/aapt2" link -o "$OUT/unsigned-res.apk" -I "$JAR" --manifest "$MANIFEST" -A "$OUT/stage" "$OUT/resources.zip"
javac -encoding UTF-8 --release 8 -classpath "$JAR" -d "$OUT/classes" $(find android/src -name '*.java')
"$BT/d8" --min-api 26 --lib "$JAR" --output "$OUT/dex" $(find "$OUT/classes" -name '*.class')
cp "$OUT/unsigned-res.apk" "$OUT/unsigned.apk"
(cd "$OUT/dex" && zip -q "$OUT/unsigned.apk" classes.dex)
"$BT/zipalign" -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"
"$BT/apksigner" sign --ks "$APK_KEYSTORE" --ks-key-alias "$APK_KEY_ALIAS" --ks-pass env:APK_KEY_PASS --key-pass env:APK_KEY_PASS --out "$OUT/$NAME" "$OUT/aligned.apk"
"$BT/apksigner" verify --verbose --print-certs "$OUT/$NAME"
"$BT/zipalign" -c -p 4 "$OUT/$NAME"
if command -v sha256sum >/dev/null; then sha256sum "$OUT/$NAME"; else shasum -a 256 "$OUT/$NAME"; fi
