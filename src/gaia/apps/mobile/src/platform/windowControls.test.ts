// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { coveredFrames, type CoveredFrame, type WindowReport } from './windowControls';

const DOTS: CoveredFrame = { x: 21, y: 43, width: 41, height: 22 };
// An iPad mini on iPadOS 27.2 gave these for an iPhone app's window, 378 points wide.
const CORNERS = { top: 32, left: 66, right: 9.5, below: 75 };
const covered = (report: Partial<WindowReport>) => coveredFrames({ frames: null, corners: null, expected: false, ...report }, 32, 378);

describe('coveredFrames', () => {
    it('takes what a newer system reports as it is, even nothing', () => {
        expect(covered({ frames: [DOTS] })).toEqual([DOTS]);
        expect(covered({ frames: [], corners: CORNERS })).toEqual([]);
    });

    it('covers nothing on an iPhone or a Mac, whose system reports nothing', () => {
        expect(covered({})).toEqual([]);
    });

    it("keeps the controls' usual place on an iPad that hasn't reported yet", () => {
        expect(covered({ expected: true })).toEqual([DOTS]);
    });

    it("ends where the controls do, from an older iPad's corner insets", () => {
        expect(covered({ corners: CORNERS })).toEqual([{ x: 0, y: 32, width: 62, height: 43 }]);
        expect(covered({ corners: { ...CORNERS, left: 90 } })).toEqual([{ x: 0, y: 32, width: 86, height: 43 }]);
    });

    it('takes the right side when the inset is there', () => {
        expect(covered({ corners: { ...CORNERS, left: 9.5, right: 66 } })).toEqual([{ x: 316, y: 32, width: 62, height: 43 }]);
    });

    it.each([
        ['no insets', { left: 0, right: 0 }],
        ['the same rounded corners', { left: 9.5, right: 9.5 }],
        ['a rounder corner on the right, as in a window at the edge of the screen', { left: 0, right: 9.5 }],
        ['nothing measured yet', { top: 0, left: 0, right: 0, below: 0 }],
        ['a top the page no longer has', { top: 200, left: 0, right: 0, below: 200 }],
        ['an inset past the middle of the window', { left: 300, right: 0 }],
    ])("keeps the controls' usual place on the left with %s", (_name, corners) => {
        expect(covered({ corners: { ...CORNERS, below: 32, ...corners } })).toEqual([DOTS]);
    });

    it("follows the page's safe area with corner insets from before it settled", () => {
        expect(covered({ corners: { ...CORNERS, top: 0, below: 43 } })).toEqual([{ x: 0, y: 32, width: 62, height: 43 }]);
    });
});

describe('the stand-in for an older iPadOS', () => {
    const swift = readFileSync(join(__dirname, '../../modules/gaia-window-controls/ios/GaiaWindowControlsModule.swift'), 'utf8');
    const podspec = readFileSync(join(__dirname, '../../modules/gaia-window-controls/ios/GaiaWindowControls.podspec'), 'utf8');

    it('is read only in a Debug build', () => {
        const device = swift.replace(/^[ \t]*#if targetEnvironment\(simulator\)\n[\s\S]*?^[ \t]*#else\n([\s\S]*?)^[ \t]*#endif\n/gm, '$1');
        expect(swift.match(/getenv\([^)]*\)/g)).toEqual(['getenv("SIMULATOR_MODEL_IDENTIFIER")']);
        const release = device.replace(/^[ \t]*#if DEBUG\n[\s\S]*?^[ \t]*#else\n([\s\S]*?)^[ \t]*#endif\n/gm, '$1');
        expect(swift).toContain('UserDefaults.standard.string(forKey: "GaiaOlderWindowControls")');
        expect(release).toMatch(/static let older: String\? = \{\n\s*return nil\n\s*\}\(\)/);
        expect(release.replace(/^\s*\/\/\/.*$/gm, '')).not.toMatch(/GaiaOlderWindowControls|UserDefaults|CommandLine|getenv|ProcessInfo\.processInfo\.(arguments|environment)/);
        expect(release).not.toContain('#if');
    });

    it("doesn't have DEBUG set for other builds", () => {
        expect(podspec).not.toMatch(/DEBUG|SWIFT_ACTIVE_COMPILATION_CONDITIONS/);
    });
});
