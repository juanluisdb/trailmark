#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../android"
if [[ $(uname) == Darwin ]]; then
  export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
else
  export ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}"
fi

if [[ ${1:-} == setup ]]; then
  mise install --locked
  if [[ ! -f "$ANDROID_HOME/platforms/android-37.2/android.jar" || ! -d "$ANDROID_HOME/build-tools/36.0.0" || ! -d "$ANDROID_HOME/platform-tools" ]]; then
    manager="$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager"
    [[ -x "$manager" ]] || manager=$(command -v sdkmanager || true)
    if [[ -z "$manager" ]]; then
      echo "Install Android SDK Command-line Tools in Android Studio and set ANDROID_HOME. Then rerun mise run setup:android." >&2
      exit 1
    fi
    mise exec -- "$manager" --sdk_root="$ANDROID_HOME" 'platforms;android-37.2' 'build-tools;36.0.0' 'platform-tools'
  fi
  exec mise exec -- ./gradlew :app:assembleDebug
fi
exec mise exec -- ./gradlew :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
