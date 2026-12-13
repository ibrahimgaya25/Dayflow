#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
sdk=${ANDROID_SDK_ROOT:-${ANDROID_HOME:?Set ANDROID_HOME or ANDROID_SDK_ROOT}}
tools="$sdk/build-tools/35.0.0"
platform="$sdk/platforms/android-35/android.jar"
java_bin="${JAVA_HOME:+$JAVA_HOME/bin/}"
mkdir -p build/assets build/classes build/dex build/res/drawable
npm_config_update_notifier=false node bundle.cjs
cp ../icon-512.png build/res/drawable/dayflow.png
"$tools/aapt2" compile --dir build/res -o build/resources.zip
"$tools/aapt2" link -I "$platform" --manifest AndroidManifest.xml -A build/assets \
  --min-sdk-version 26 --target-sdk-version 35 --version-code 1 --version-name 1.0.0 \
  -o build/unsigned.apk build/resources.zip
"${java_bin}javac" --release 8 -classpath "$platform" -d build/classes src/*.java
JAVA_HOME=${JAVA_HOME:-} "$tools/d8" --lib "$platform" --min-api 26 --output build/dex build/classes/com/dayflow/android/*.class
zip -q -j build/unsigned.apk build/dex/classes.dex
"$tools/zipalign" -f -p 4 build/unsigned.apk build/aligned.apk
key=${DAYFLOW_KEYSTORE:-build/dayflow-test.jks}
if [[ -z ${DAYFLOW_KEYSTORE:-} && ! -f "$key" ]]; then
  "${java_bin}keytool" -genkeypair -keystore "$key" -storepass android -keypass android \
    -alias dayflow -keyalg RSA -keysize 2048 -validity 10000 -dname 'CN=DayFlow Test'
fi
export DAYFLOW_STORE_PASSWORD=${DAYFLOW_STORE_PASSWORD:-android}
export DAYFLOW_KEY_PASSWORD=${DAYFLOW_KEY_PASSWORD:-android}
"$tools/apksigner" sign --ks "$key" --ks-key-alias "${DAYFLOW_KEY_ALIAS:-dayflow}" \
  --ks-pass env:DAYFLOW_STORE_PASSWORD --key-pass env:DAYFLOW_KEY_PASSWORD \
  --out build/DayFlow-Android.apk build/aligned.apk
"$tools/apksigner" verify --verbose build/DayFlow-Android.apk
