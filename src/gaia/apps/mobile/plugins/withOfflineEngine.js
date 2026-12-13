// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

const { withPodfile } = require('expo/config-plugins');

// Autolinking scans ./modules only; this adds the folder holding the offline engine's module, for builds that ask for it.
const LINE = "  use_expo_modules!(searchPaths: [File.expand_path('../optional-modules', __dir__)])";
const ANCHOR = /^ {2}use_expo_modules!\s*$/m;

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

/** Applied only with GAIA_OFFLINE_ENGINE=1 (see app.config.ts); without it the Podfile stays Expo's own. */
module.exports = function withOfflineEngine(config) {
    return withPodfile(config, (cfg) => {
        cfg.modResults.contents = withSearchPath(cfg.modResults.contents);
        return cfg;
    });
};
module.exports.withSearchPath = withSearchPath;
