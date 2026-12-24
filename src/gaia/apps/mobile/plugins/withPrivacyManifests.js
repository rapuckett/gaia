// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

const { withPodfile } = require('expo/config-plugins');

const BEGIN = '# @generated begin withPrivacyManifests (plugins/withPrivacyManifests.js)';
const END = '# @generated end withPrivacyManifests';

const BLOCK = `${BEGIN}
post_integrate do |installer|
  require File.expand_path('../plugins/privacyManifests/phases.rb', __dir__)
  GaiaPrivacyManifests.add_phases(installer)
end
${END}`;

function withHook(podfile) {
    const start = podfile.indexOf(BEGIN);
    let rest = podfile;
    if (start !== -1) {
        const end = podfile.indexOf(END, start);
        if (end === -1) {
            throw new Error(`withPrivacyManifests: ios/Podfile has "${BEGIN}" but no "${END}"; run \`npx expo prebuild --clean\`.`);
        }
        rest = podfile.slice(0, start) + podfile.slice(end + END.length);
    }
    // CocoaPods allows one post_integrate hook per Podfile.
    if (/^\s*post_integrate\b/m.test(rest)) {
        throw new Error('withPrivacyManifests: ios/Podfile already has a post_integrate hook; call GaiaPrivacyManifests.add_phases from it and update plugins/withPrivacyManifests.js.');
    }
    return `${rest.trimEnd()}\n\n${BLOCK}\n`;
}

/**
 * Gives Hermes a privacy manifest before it is signed, and fails the iOS build unless Hermes and SDWebImage both have
 * one. SDWebImage's comes with its source, which package.json's expo.autolinking.ios.buildFromSource builds.
 */
module.exports = function withPrivacyManifests(config) {
    return withPodfile(config, (cfg) => {
        cfg.modResults.contents = withHook(cfg.modResults.contents);
        return cfg;
    });
};
module.exports.withHook = withHook;
