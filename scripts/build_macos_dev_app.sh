#!/bin/zsh
set -euo pipefail

repo_root=${0:A:h:h}
cef_dist=${SWITCHBOARD_CEF_DIST:-}
media_sdk="$repo_root/target/cef-media-sdk-158"
build_smoke=${SWITCHBOARD_BUILD_SMOKE:-0}
build_extension_qa=${SWITCHBOARD_BUILD_EXTENSION_QA:-0}
rust_dir=debug
cargo_flags=()
if [[ "$#" == 1 && "$1" == --release ]]; then
  rust_dir=release
  cargo_flags=(--release)
elif (( $# )); then
  print -u2 "Usage: $0 [--release]"
  exit 2
fi

if [[ ("$build_smoke" == "1" || "$build_smoke" == "true") && \
      ("$build_extension_qa" == "1" || "$build_extension_qa" == "true") ]]; then
  print -u2 "SWITCHBOARD_BUILD_SMOKE and SWITCHBOARD_BUILD_EXTENSION_QA are mutually exclusive"
  exit 2
fi

if [[ "$build_smoke" == "1" || "$build_smoke" == "true" ]]; then
  app_name="Switchboard Smoke"
  bundle_id="dev.switchboard.browser.smoke"
elif [[ "$build_extension_qa" == "1" || "$build_extension_qa" == "true" ]]; then
  app_name="Switchboard Extension QA"
  bundle_id="dev.switchboard.browser.extension-qa"
else
  app_name="Switchboard Dev"
  bundle_id="dev.switchboard.browser"
fi

if [[ -z "$cef_dist" && ( -e "$media_sdk/active.sha256" || -L "$media_sdk/active.sha256" ) ]]; then
  cef_dist=$(python3 "$repo_root/scripts/build_media_cef.py" check)
  print -r -- "Using verified H.264/AAC CEF distribution ${cef_dist:t}"
fi

if [[ -n "$cef_dist" ]]; then
  cef_framework="$cef_dist/Release/Chromium Embedded Framework.framework"
else
  cef_framework="$repo_root/target/dev-bundle/Switchboard Dev.app/Contents/Frameworks/Chromium Embedded Framework.framework"
  if [[ ! -x "$cef_framework/Chromium Embedded Framework" ]]; then
    print -u2 "Build the media SDK or set SWITCHBOARD_CEF_DIST to the pinned CEF 158 distribution"
    exit 2
  fi
  print -r -- "Reusing the CEF framework from the existing dev bundle"
fi

if [[ ! -x "$cef_framework/Chromium Embedded Framework" ]]; then
  print -u2 "CEF framework is incomplete: $cef_framework"
  exit 2
fi

# A pre-upgrade Dev bundle or explicit SDK can still contain an older engine.
# Reject it before replacing any signed app, even if the executable exists.
framework_version=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' \
  "$cef_framework/Resources/Info.plist")
if [[ "$framework_version" != "158.0.7.0" ]]; then
  print -u2 "Expected CEF 158.0.7, found $framework_version. Build the media SDK or set SWITCHBOARD_CEF_DIST."
  exit 2
fi

cargo build --manifest-path "$repo_root/Cargo.toml" -p switchboard-app "${cargo_flags[@]}"
rust_binary="$repo_root/target/$rust_dir/switchboard-app"

bundle_root="$repo_root/target/dev-bundle"
mkdir -p "$bundle_root"
stage=$(mktemp -d "$bundle_root/.build.XXXXXX")
destination="$bundle_root/$app_name.app"
app="$stage/$app_name.app"
cleanup_stage() {
  if [[ -e "$stage/previous.app" && ! -e "$destination" ]]; then
    mv "$stage/previous.app" "$destination" || return 1
  fi
  rm -rf "$stage"
}
trap cleanup_stage EXIT

contents="$app/Contents"
frameworks="$contents/Frameworks"
macos="$contents/MacOS"
resources="$contents/Resources"

mkdir -p "$frameworks" "$macos" "$resources"
cp "$repo_root/packaging/macos/Info.plist" "$contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleDisplayName $app_name" "$contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleName $app_name" "$contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier $bundle_id" "$contents/Info.plist"
cp "$rust_binary" "$macos/switchboard-app"
ditto "$cef_framework" "$frameworks/Chromium Embedded Framework.framework"

helper_names=(
  "Switchboard Helper"
  "Switchboard Helper (Renderer)"
  "Switchboard Helper (GPU)"
  "Switchboard Helper (Plugin)"
  "Switchboard Helper (Alerts)"
)

for helper_name in $helper_names; do
  helper_app="$frameworks/$helper_name.app"
  helper_contents="$helper_app/Contents"
  mkdir -p "$helper_contents/MacOS"
  cp "$repo_root/packaging/macos/Helper-Info.plist" "$helper_contents/Info.plist"
  cp "$rust_binary" "$helper_contents/MacOS/$helper_name"
  /usr/libexec/PlistBuddy -c "Set :CFBundleExecutable $helper_name" "$helper_contents/Info.plist"
  /usr/libexec/PlistBuddy -c "Set :CFBundleDisplayName $helper_name" "$helper_contents/Info.plist"
  /usr/libexec/PlistBuddy -c "Set :CFBundleName $helper_name" "$helper_contents/Info.plist"
  if [[ "$helper_name" == "Switchboard Helper (Alerts)" ]]; then
    helper_id="helper.alerts"
  else
    helper_id=$(print -r -- "$helper_name" | tr '[:upper:] ()' '[:lower:].--')
  fi
  /usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier $bundle_id.$helper_id" "$helper_contents/Info.plist"
done

codesign --force --sign - "$frameworks/Chromium Embedded Framework.framework"
for helper_name in $helper_names; do
  if [[ "$helper_name" == "Switchboard Helper (Alerts)" ]]; then
    codesign --force --sign - "$frameworks/$helper_name.app"
  else
    codesign --force --sign - --entitlements "$repo_root/packaging/macos/helper.entitlements" "$frameworks/$helper_name.app"
  fi
done
codesign --force --sign - --entitlements "$repo_root/packaging/macos/app.entitlements" "$app"
codesign --verify --deep --strict "$app"

# Keep the last working bundle intact until its replacement passes signing.
if [[ -e "$destination" ]]; then
  mv "$destination" "$stage/previous.app"
fi
mv "$app" "$destination"
print -r -- "$destination"
