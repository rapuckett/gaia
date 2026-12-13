// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/* eslint-disable @typescript-eslint/no-require-imports */
import type { ExpoConfig } from 'expo/config';

import appConfig, { readOfflineEngine } from '../app.config';

const { setDeploymentTarget, withSearchPath } = require('../plugins/withOfflineEngine');

const ENTITLEMENT = 'com.apple.developer.kernel.increased-memory-limit';

function configWith(flag: string | undefined): ExpoConfig {
    const saved = { env: process.env.APP_ENV, flag: process.env.GAIA_OFFLINE_ENGINE };
    process.env.APP_ENV = 'production';
    if (flag === undefined) delete process.env.GAIA_OFFLINE_ENGINE;
    else process.env.GAIA_OFFLINE_ENGINE = flag;
    try {
        return appConfig();
    } finally {
        if (saved.env === undefined) delete process.env.APP_ENV;
        else process.env.APP_ENV = saved.env;
        if (saved.flag === undefined) delete process.env.GAIA_OFFLINE_ENGINE;
        else process.env.GAIA_OFFLINE_ENGINE = saved.flag;
    }
}

const plugins = (config: ExpoConfig) => (config.plugins ?? []).map((p) => (Array.isArray(p) ? p[0] : p));

function pluginOptions(config: ExpoConfig, name: string): unknown {
    const entry = (config.plugins ?? []).find((p) => Array.isArray(p) && p[0] === name);
    return Array.isArray(entry) ? entry[1] : undefined;
}

const PODFILE = ["target 'GAIA' do", '  use_expo_modules!', '', '  config = use_native_modules!(config_command)', 'end', ''].join('\n');

describe('the offline engine build flag', () => {
    it("leaves the default build without the engine, its plugin, the memory entitlement, file sharing or a raised iOS minimum", () => {
        for (const flag of [undefined, '', '0']) {
            const config = configWith(flag);
            expect(config.ios?.entitlements).toBeUndefined();
            expect(config.ios?.infoPlist).not.toHaveProperty('UIFileSharingEnabled');
            expect(config.ios?.infoPlist).not.toHaveProperty('LSSupportsOpeningDocumentsInPlace');
            expect(plugins(config)).not.toContain('./plugins/withOfflineEngine');
            // Expo's template minimum (16.4) stands: nothing else in the config sets one.
            expect(plugins(config)).not.toContain('expo-build-properties');
            expect(JSON.stringify(config)).not.toMatch(/deploymentTarget/i);
        }
    });

    it('links the engine, asks for the larger memory limit, shares its files with Finder and needs iOS 17 with GAIA_OFFLINE_ENGINE=1', () => {
        const config = configWith('1');
        expect(config.ios?.entitlements).toEqual({ [ENTITLEMENT]: true });
        // Finder's file sharing, for copying the model in over USB.
        expect(config.ios?.infoPlist).toMatchObject({ UIFileSharingEnabled: true, LSSupportsOpeningDocumentsInPlace: true });
        expect(pluginOptions(config, './plugins/withOfflineEngine')).toEqual({ iosDeploymentTarget: '17.0' });
        expect(config.android?.package).toBe('ai.amd.gaia.mobile');
    });

    it("raises every app build configuration's iOS minimum, and fails when the project names none", () => {
        const section = {
            A: { isa: 'XCBuildConfiguration', buildSettings: { IPHONEOS_DEPLOYMENT_TARGET: '16.4', PRODUCT_NAME: 'GAIA' } },
            A_comment: 'Debug',
            B: { isa: 'XCBuildConfiguration', buildSettings: { IPHONEOS_DEPLOYMENT_TARGET: '16.4' } },
            C: { isa: 'XCBuildConfiguration', buildSettings: { SDKROOT: 'iphoneos' } },
        };
        expect(setDeploymentTarget(section, '17.0')).toBe(2);
        expect([section.A.buildSettings.IPHONEOS_DEPLOYMENT_TARGET, section.B.buildSettings.IPHONEOS_DEPLOYMENT_TARGET]).toEqual(['17.0', '17.0']);
        expect(section.C.buildSettings).toEqual({ SDKROOT: 'iphoneos' });
        expect(() => setDeploymentTarget({ C: section.C }, '17.0')).toThrow(/no IPHONEOS_DEPLOYMENT_TARGET/);
    });

    it('refuses any other value instead of guessing', () => {
        expect(readOfflineEngine('1')).toBe(true);
        expect(readOfflineEngine('0')).toBe(false);
        expect(() => readOfflineEngine('true')).toThrow(/GAIA_OFFLINE_ENGINE must be "1" or unset, but it is "true"/);
        expect(() => configWith('yes')).toThrow(/GAIA_OFFLINE_ENGINE/);
    });

    it("adds optional-modules to the Podfile's autolinking once, and fails when the template's line moved", () => {
        const once = withSearchPath(PODFILE) as string;
        expect(withSearchPath(once)).toBe(once);
        expect(once).toContain("  use_expo_modules!(searchPaths: [File.expand_path('../optional-modules', __dir__)])");
        expect(once).not.toMatch(/^ {2}use_expo_modules!\s*$/m);
        expect(() => withSearchPath("target 'GAIA' do\nend\n")).toThrow(/no bare "  use_expo_modules!" line/);
    });

    it('keeps the module out of the folder autolinking scans by default', () => {
        const fs = require('fs') as typeof import('fs');
        const path = require('path') as typeof import('path');
        const root = path.join(__dirname, '..');
        expect(fs.existsSync(path.join(root, 'modules', 'gaia-offline-engine'))).toBe(false);
        expect(fs.existsSync(path.join(root, 'optional-modules', 'gaia-offline-engine', 'expo-module.config.json'))).toBe(true);
        const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { expo?: { autolinking?: { nativeModulesDir?: string; searchPaths?: string[] } } };
        expect(pkg.expo?.autolinking?.nativeModulesDir).toBeUndefined();
        expect(pkg.expo?.autolinking?.searchPaths ?? []).not.toContain('./optional-modules');
    });
});
