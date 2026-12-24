#!/bin/bash
# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT

# Run by the two Xcode build phases that phases.rb adds.
#   add     before CocoaPods embeds and signs the frameworks: puts Hermes's privacy manifest in its framework
#   verify  last: fails the build unless the app holds both manifests
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
manifest="$here/hermes/PrivacyInfo.xcprivacy"

fail() {
    echo "error: [GAIA privacy manifests] $1" >&2
    exit 1
}

# Apple's required-reason APIs that the Hermes manifest does not declare (it declares file timestamps: stat, fstat).
UNDECLARED='^_(mach_absolute_time|statfs|statfs64|statvfs|fstatfs|fstatfs64|fstatvfs|getattrlist|fgetattrlist|getattrlistat|getattrlistbulk|OBJC_CLASS_\$_(NSUserDefaults|NSProcessInfo|UITextInputMode)|NSFileSystem(FreeSize|Size)|NSURLVolume(AvailableCapacity.*|TotalCapacity)Key)$'

add() {
    local framework="${PODS_XCFRAMEWORKS_BUILD_DIR:?}/hermes-engine/Pre-built/hermesvm.framework"
    local vendored="${PODS_ROOT:?}/hermes-engine/destroot/Library/Frameworks/universal/hermesvm.xcframework"
    [ -f "$framework/hermesvm" ] || fail "no Hermes framework at $framework. React Native changed how it ships Hermes; update plugins/privacyManifests."
    [ -d "$vendored" ] || fail "no Hermes xcframework at $vendored. React Native changed how it ships Hermes; update plugins/privacyManifests."
    if [ -n "$(find "$vendored" -name PrivacyInfo.xcprivacy)" ]; then
        fail "Hermes now ships its own privacy manifest. Remove GAIA's copy (plugins/privacyManifests/hermes) and use theirs."
    fi
    local symbols undeclared
    symbols="$(xcrun nm -u "$framework/hermesvm")" || fail "could not read the symbols of $framework/hermesvm."
    undeclared="$(awk '{ print $NF }' <<<"$symbols" | grep -E "$UNDECLARED" | sort -u | tr '\n' ' ' || true)"
    [ -z "$undeclared" ] || fail "Hermes uses APIs its manifest does not declare: ${undeclared}. Update plugins/privacyManifests/hermes/PrivacyInfo.xcprivacy."
    cp "$manifest" "$framework/PrivacyInfo.xcprivacy"
}

verify() {
    local frameworks="${TARGET_BUILD_DIR:?}/${FRAMEWORKS_FOLDER_PATH:?}"
    local hermes="$frameworks/hermesvm.framework"
    local image="$TARGET_BUILD_DIR/${UNLOCALIZED_RESOURCES_FOLDER_PATH:?}/SDWebImage.bundle/PrivacyInfo.xcprivacy"
    cmp -s "$manifest" "$hermes/PrivacyInfo.xcprivacy" || fail "$hermes has no privacy manifest, or an old one. Clean the build folder and build again."
    if [ "${CODE_SIGNING_ALLOWED:-NO}" = YES ] && [ -n "${EXPANDED_CODE_SIGN_IDENTITY:-}" ]; then
        codesign --verify --strict "$hermes" || fail "the signature of $hermes does not cover its privacy manifest."
    fi
    if [ -e "$frameworks/SDWebImage.framework" ]; then
        fail "the app embeds Expo's prebuilt SDWebImage, which has no privacy manifest. Keep ExpoImage in package.json's expo.autolinking.ios.buildFromSource, run pod install and clean the build folder."
    fi
    # Xcode may store the plist as binary, so look for the category instead of comparing files.
    grep -aq NSPrivacyAccessedAPICategoryFileTimestamp "$image" 2>/dev/null || fail "SDWebImage's privacy manifest is missing at $image."
}

case "${1:-}" in
    add) add ;;
    verify) verify ;;
    *) fail "usage: manifests.sh add|verify" ;;
esac
