// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const MOBILE = join(__dirname, '..');

let project: string;

// Expo starts from an existing ios/ or android/, whose links may be an older build's, so the app is linked without them.
beforeAll(() => {
    project = mkdtempSync(join(tmpdir(), 'url-schemes-'));
    for (const name of readdirSync(MOBILE)) {
        if (!['ios', 'android', '.expo'].includes(name)) symlinkSync(join(MOBILE, name), join(project, name));
    }
});
afterAll(() => rmSync(project, { recursive: true, force: true }));

interface Introspected {
    _internal: {
        modResults: {
            ios: { infoPlist: { CFBundleURLTypes: { CFBundleURLSchemes: string[] }[] } };
            android: {
                manifest: {
                    manifest: { application: { activity: { 'intent-filter'?: { data?: { $: Record<string, string> }[] }[] }[] }[] };
                };
            };
        };
    };
}

/** The links each platform would register, from Expo's own prebuild config: it also applies plugins app.config.ts doesn't list. */
function schemesOf(appEnv: string): { ios: string[]; android: string[] } {
    // Only what Expo needs, so a push, relay or engine setting in the caller's shell can't change the answer.
    const env = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, APP_ENV: appEnv, EXPO_NO_DOTENV: '1', EXPO_NO_TELEMETRY: '1' };
    const { status, stdout, stderr } = spawnSync(process.execPath, [join(MOBILE, 'node_modules/expo/bin/cli'), 'config', '--type', 'introspect', '--json'], {
        cwd: project,
        encoding: 'utf8',
        env: env as unknown as NodeJS.ProcessEnv,
        maxBuffer: 16 * 1024 * 1024,
    });
    if (status !== 0) throw new Error(`expo config --type introspect failed for APP_ENV=${appEnv}: ${stderr}`);
    const { ios, android } = (JSON.parse(stdout) as Introspected)._internal.modResults;
    const links = android.manifest.manifest.application
        .flatMap((app) => app.activity)
        .flatMap((activity) => activity['intent-filter'] ?? [])
        .flatMap((filter) => filter.data ?? [])
        .map((data) => data.$['android:scheme']);
    return {
        ios: [...new Set(ios.infoPlist.CFBundleURLTypes.flatMap((type) => type.CFBundleURLSchemes))].sort(),
        android: [...new Set(links)].sort(),
    };
}

describe('the links a build registers', () => {
    it("are only GAIA's own in a store or TestFlight build", () => {
        expect(schemesOf('production')).toEqual({ ios: ['ai.amd.gaia.mobile'], android: ['ai.amd.gaia.mobile'] });
    }, 60_000);

    it('include the Expo dev client link in a development build', () => {
        const both = ['ai.amd.gaia.mobile.dev', 'exp+gaia-mobile'];
        expect(schemesOf('development')).toEqual({ ios: both, android: both });
    }, 60_000);
});
