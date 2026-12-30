#!/usr/bin/env bash
# Separate application ID; original analyzer source and installed data remain intact.
set -euo pipefail
cd "$(dirname "$0")/../.."
SDK="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-}}"
: "${SDK:?Set ANDROID_SDK_ROOT}" "${APK_KEYSTORE:?Set APK_KEYSTORE}" "${APK_KEY_ALIAS:?Set APK_KEY_ALIAS}" "${APK_KEY_PASS:?Set APK_KEY_PASS}"
export APK_KEY_PASS
BT="$SDK/build-tools/35.0.0"
JAR="$SDK/platforms/android-35/android.jar"
OUT="${RDG_APK_OUT:-$PWD/tools/rdg/android-build}"
mkdir -p "$OUT";OUT="$(cd "$OUT" && pwd)"
mkdir -p "$OUT/stage" "$OUT/classes" "$OUT/dex" "$OUT/src"
node tools/rdg/build.mjs "$OUT/bundle"
rm -rf "$OUT/stage/web";cp -R "$OUT/bundle/web" "$OUT/stage/web"
python3 - "$OUT" <<'PY'
import pathlib,sys
root=pathlib.Path(sys.argv[1]); m=pathlib.Path('android/AndroidManifest.xml').read_text()
m=m.replace('package="org.checkers.analyzer.js"','package="org.checkers.rdg.v2"').replace('android:versionCode="19"','android:versionCode="2"').replace('android:versionName="0.4.1-android.19"','android:versionName="2.0"').replace('android:label="Шашечный анализатор"','android:label="RDG База партий 2"')
assert 'org.checkers.rdg' in m
(root/'AndroidManifest.xml').write_text(m)
j=pathlib.Path('android/src/org/checkers/analyzer/MainActivity.java').read_text()
j=j.replace('i.setType("*/*");','i.setType("*/*"); i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);')
old='''cb.onReceiveValue(result == RESULT_OK && data != null && data.getData() != null && "content".equals(data.getData().getScheme()) ?
                new Uri[]{data.getData()} : null);'''
new='''java.util.ArrayList<Uri> uris = new java.util.ArrayList<>();
            if (result == RESULT_OK && data != null) {
                ClipData clip = data.getClipData();
                if (clip != null) for (int n = 0; n < clip.getItemCount(); n++) {
                    Uri u = clip.getItemAt(n).getUri(); if (u != null && "content".equals(u.getScheme())) uris.add(u);
                } else if (data.getData() != null && "content".equals(data.getData().getScheme())) uris.add(data.getData());
            }
            cb.onReceiveValue(uris.isEmpty() ? null : uris.toArray(new Uri[0]));'''
assert old in j;j=j.replace(old,new).replace('"R19 / Android API "', '"RDG 2.0 / Android API "').replace('"Checkers Analyzer"', '"RDG Packer"')
(root/'src/MainActivity.java').write_text(j)
PY
"$BT/aapt2" compile --dir android/res -o "$OUT/resources.zip"
"$BT/aapt2" link -o "$OUT/unsigned-res.apk" -I "$JAR" --manifest "$OUT/AndroidManifest.xml" -A "$OUT/stage" "$OUT/resources.zip"
javac -encoding UTF-8 --release 8 -classpath "$JAR" -d "$OUT/classes" "$OUT/src/MainActivity.java"
"$BT/d8" --min-api 26 --lib "$JAR" --output "$OUT/dex" $(find "$OUT/classes" -name '*.class')
cp "$OUT/unsigned-res.apk" "$OUT/unsigned.apk"
(cd "$OUT/dex" && zip -q "$OUT/unsigned.apk" classes.dex)
"$BT/zipalign" -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"
"$BT/apksigner" sign --ks "$APK_KEYSTORE" --ks-key-alias "$APK_KEY_ALIAS" --ks-pass env:APK_KEY_PASS --key-pass env:APK_KEY_PASS --out "$OUT/RDG-Packer-2.0.apk" "$OUT/aligned.apk"
"$BT/apksigner" verify --verbose --print-certs "$OUT/RDG-Packer-2.0.apk"
"$BT/zipalign" -c -p 4 "$OUT/RDG-Packer-2.0.apk"
"$BT/aapt2" dump badging "$OUT/RDG-Packer-2.0.apk" | head -15
