// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

const { withPodfile, withPodfileProperties, withXcodeProject } = require('expo/config-plugins');

// Autolinking scans ./modules only; this adds the folder holding the offline engine's module, for builds that ask for it.
const LINE = "  use_expo_modules!(searchPaths: [File.expand_path('../optional-modules', __dir__)])";
const ANCHOR = /^ {2}use_expo_modules!\s*$/m;
const TARGET = /^[0-9]+\.[0-9]+$/;

/** Points use_expo_modules! at optional-modules/ as well, once; fails loudly when the template's line has moved. */
function withSearchPath(podfile) {
    if (podfile.includes(LINE)) return podfile;
    if (!ANCHOR.test(podfile)) {
        throw new Error(
            'withOfflineEngine: ios/Podfile has no bare "  use_expo_modules!" line to extend. Expo changed its Podfile template; update plugins/withOfflineEngine.js.',
        );
    }
    return podfile.replace(ANCHOR, LINE);
}

/** Every build configuration in the app's Xcode project that names a deployment target gets `target`; returns how many. */
function setDeploymentTarget(configurations, target) {
    let set = 0;
    for (const entry of Object.values(configurations)) {
        const settings = entry && typeof entry === 'object' ? entry.buildSettings : undefined;
        if (!settings || settings.IPHONEOS_DEPLOYMENT_TARGET === undefined) continue;
        settings.IPHONEOS_DEPLOYMENT_TARGET = target;
        set += 1;
    }
    if (set === 0) {
        throw new Error('withOfflineEngine: the Xcode project has no IPHONEOS_DEPLOYMENT_TARGET to raise. Expo changed its project template; update plugins/withOfflineEngine.js.');
    }
    return set;
}

/**
 * Applied only with GAIA_OFFLINE_ENGINE=1 (see app.config.ts); without it the Podfile and project stay Expo's own.
 * `iosDeploymentTarget` is the engine library's minimum iOS, so the build can't install where the engine can't run.
 */
module.exports = function withOfflineEngine(config, { iosDeploymentTarget } = {}) {
    if (typeof iosDeploymentTarget !== 'string' || !TARGET.test(iosDeploymentTarget)) {
        throw new Error(`withOfflineEngine: "iosDeploymentTarget" must be an iOS version such as "17.0", got ${JSON.stringify(iosDeploymentTarget)}. It is set in app.config.ts.`);
    }
    config = withPodfile(config, (cfg) => {
        cfg.modResults.contents = withSearchPath(cfg.modResults.contents);
        return cfg;
    });
    // The Podfile's `platform :ios` reads this, so every pod builds for the same minimum.
    config = withPodfileProperties(config, (cfg) => {
        cfg.modResults['ios.deploymentTarget'] = iosDeploymentTarget;
        return cfg;
    });
    return withXcodeProject(config, (cfg) => {
        setDeploymentTarget(cfg.modResults.pbxXCBuildConfigurationSection(), iosDeploymentTarget);
        return cfg;
    });
};
module.exports.withSearchPath = withSearchPath;
module.exports.setDeploymentTarget = setDeploymentTarget;
