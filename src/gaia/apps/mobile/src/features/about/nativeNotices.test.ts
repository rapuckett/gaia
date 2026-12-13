// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import fs from 'fs';
import path from 'path';

import { NATIVE_NOTICES, VENDORED_NATIVE_LIBRARIES } from './nativeNotices';

const podspec = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'optional-modules', 'gaia-offline-engine', 'ios', 'GaiaOfflineEngine.podspec'), 'utf8');

/** The libraries the podspec links: its vendored frameworks (`Vendor/<name>.xcframework`) and its `-l<name>` linker flags (`lib<name>.a`). */
function linkedLibraries(): string[] {
    const frameworks = [...podspec.matchAll(/vendored_frameworks\s*=\s*'Vendor\/([^']+)'/g)].map((m) => m[1]);
    const archives = [...podspec.matchAll(/OTHER_LDFLAGS'\s*=>\s*'[^']*?-l(\w+)/g)].map((m) => `lib${m[1]}.a`);
    return [...frameworks, ...archives];
}

describe('native library notices', () => {
    it('finds what the podspec links', () => {
        expect(linkedLibraries().sort()).toEqual(['libtfqwen4.a', 'llama.xcframework']);
    });

    it('lists a notice for every library the podspec links, so a new one without a notice fails here', () => {
        const unlisted = linkedLibraries().filter((lib) => !VENDORED_NATIVE_LIBRARIES.some((v) => v.podspecMarker === lib));
        expect(unlisted).toEqual([]);
        for (const lib of VENDORED_NATIVE_LIBRARIES) {
            const notice = NATIVE_NOTICES.find((n) => n.name === lib.name);
            expect(notice?.licenseText.length ?? 0).toBeGreaterThan(500);
        }
    });

    it('carries the Apache-2.0 text and the NOTICE with TensorFold, and the MIT text with llama.cpp', () => {
        const tensorfold = NATIVE_NOTICES.find((n) => n.name === 'TensorFold');
        expect(tensorfold?.license).toBe('Apache-2.0');
        expect(tensorfold?.licenseText).toContain('Apache License');
        expect(tensorfold?.licenseText).toContain('Copyright 2026 TensorFold contributors');
        const llama = NATIVE_NOTICES.find((n) => n.name === 'llama.cpp');
        expect(llama?.license).toBe('MIT');
        expect(llama?.licenseText).toContain('The ggml authors');
    });
});
