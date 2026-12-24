// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/* eslint-disable @typescript-eslint/no-require-imports */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const { withHook } = require('../plugins/withPrivacyManifests');
const pkg = require('../package.json');

const DIR = join(__dirname, '../plugins/privacyManifests');
const MANIFEST = readFileSync(join(DIR, 'hermes/PrivacyInfo.xcprivacy'), 'utf8');
const VENDORED = 'Pods/hermes-engine/destroot/Library/Frameworks/universal/hermesvm.xcframework';
const COPIED = 'xc/hermes-engine/Pre-built/hermesvm.framework';
const EMBEDDED = 'out/GAIA.app/Frameworks/hermesvm.framework';
const IMAGE = 'out/GAIA.app/SDWebImage.bundle/PrivacyInfo.xcprivacy';

let root: string;

function put(path: string, text = '') {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
}

function run(step: string, symbols = '_stat _fstat _clock_gettime_nsec_np') {
    put('bin/xcrun', `#!/bin/sh\nprintf '                 U %s\\n' ${symbols.replace(/\$/g, '\\$')}\n`);
    chmodSync(join(root, 'bin/xcrun'), 0o755);
    const { status, stderr } = spawnSync('bash', [join(DIR, 'manifests.sh'), step], {
        encoding: 'utf8',
        env: {
            ...process.env,
            PATH: `${join(root, 'bin')}:${process.env.PATH}`,
            PODS_ROOT: join(root, 'Pods'),
            PODS_XCFRAMEWORKS_BUILD_DIR: join(root, 'xc'),
            TARGET_BUILD_DIR: join(root, 'out'),
            FRAMEWORKS_FOLDER_PATH: 'GAIA.app/Frameworks',
            UNLOCALIZED_RESOURCES_FOLDER_PATH: 'GAIA.app',
            CODE_SIGNING_ALLOWED: 'NO',
        },
    });
    return { status, stderr };
}

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'privacy-manifests-'));
    put(`${VENDORED}/Info.plist`);
    put(`${COPIED}/hermesvm`);
    put(`${EMBEDDED}/PrivacyInfo.xcprivacy`, MANIFEST);
    put(IMAGE, 'NSPrivacyAccessedAPICategoryFileTimestamp');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('withPrivacyManifests', () => {
    it('adds its hook to the Podfile once, and refuses a second post_integrate hook', () => {
        const once = withHook("target 'GAIA' do\nend\n");
        expect(withHook(once)).toBe(once);
        expect(once.match(/^post_integrate do/gm)).toHaveLength(1);
        expect(() => withHook('post_integrate do |i|\nend\n')).toThrow(/already has a post_integrate hook/);
    });

    it('builds SDWebImage from source, whose pod carries its manifest', () => {
        expect(pkg.expo.autolinking.ios.buildFromSource).toContain('ExpoImage');
    });
});

describe('manifests.sh add', () => {
    it("puts Hermes's manifest in the framework that gets embedded", () => {
        expect(run('add')).toEqual({ status: 0, stderr: '' });
        expect(readFileSync(join(root, COPIED, 'PrivacyInfo.xcprivacy'), 'utf8')).toBe(MANIFEST);
    });

    it.each(['_mach_absolute_time', '_statfs', '_OBJC_CLASS_$_NSUserDefaults'])('fails when Hermes starts using %s', (symbol) => {
        const { status, stderr } = run('add', `_stat ${symbol}`);
        expect(status).toBe(1);
        expect(stderr).toContain(symbol);
        expect(existsSync(join(root, COPIED, 'PrivacyInfo.xcprivacy'))).toBe(false);
    });

    it('fails when Hermes has moved, or ships its own manifest', () => {
        put(`${VENDORED}/ios-arm64/hermesvm.framework/PrivacyInfo.xcprivacy`);
        expect(run('add').stderr).toMatch(/now ships its own/);
        rmSync(join(root, COPIED), { recursive: true });
        expect(run('add')).toMatchObject({ status: 1, stderr: expect.stringMatching(/no Hermes framework/) });
    });
});

describe('manifests.sh verify', () => {
    it('passes when the app holds both manifests', () => {
        expect(run('verify')).toEqual({ status: 0, stderr: '' });
    });

    it('fails when either manifest is missing, or the prebuilt SDWebImage is back', () => {
        put('out/GAIA.app/Frameworks/SDWebImage.framework/SDWebImage');
        expect(run('verify')).toMatchObject({ status: 1, stderr: expect.stringMatching(/prebuilt SDWebImage/) });
        rmSync(join(root, 'out/GAIA.app/Frameworks/SDWebImage.framework'), { recursive: true });
        rmSync(join(root, IMAGE));
        expect(run('verify')).toMatchObject({ status: 1, stderr: expect.stringMatching(/SDWebImage's privacy manifest is missing/) });
        rmSync(join(root, EMBEDDED, 'PrivacyInfo.xcprivacy'));
        expect(run('verify')).toMatchObject({ status: 1, stderr: expect.stringMatching(/hermesvm.framework has no privacy manifest/) });
    });
});
