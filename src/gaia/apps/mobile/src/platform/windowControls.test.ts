// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { coveredFrames, type CoveredFrame } from './windowControls';

const DOTS: CoveredFrame = { x: 21, y: 43, width: 41, height: 22 };
// An iPad mini on iPadOS 27.2 gave these for an iPhone app's window, 378 points wide.
const CORNERS = { top: 32, left: 66, right: 9.5, below: 75, windowWidth: 378 };
const right = (frames: readonly CoveredFrame[]) => frames.map((f) => f.x + f.width);

describe('coveredFrames', () => {
    it('takes what a newer system reports as it is, even nothing', () => {
        expect(coveredFrames({ frames: [DOTS], corners: null })).toEqual([DOTS]);
        expect(coveredFrames({ frames: [], corners: CORNERS })).toEqual([]);
    });

    it('covers nothing on an iPhone whose system reports nothing', () => {
        expect(coveredFrames({ frames: null, corners: null })).toEqual([]);
    });

    it("ends where the controls do, from an older iPad's corner insets", () => {
        expect(coveredFrames({ frames: null, corners: CORNERS })).toEqual([{ x: 0, y: 32, width: 62, height: 43 }]);
        expect(right([DOTS])).toEqual([62]);
        expect(right(coveredFrames({ frames: null, corners: { ...CORNERS, left: 90 } }))).toEqual([86]);
    });

    it('takes the right side when the inset is there', () => {
        expect(coveredFrames({ frames: null, corners: { ...CORNERS, left: 9.5, right: 66 } })).toEqual([{ x: 316, y: 32, width: 62, height: 43 }]);
    });

    it.each([
        ['no insets', 0, 0],
        ['the same rounded corners', 9.5, 9.5],
        ['a rounder corner on the right, as in a window at the edge of the screen', 0, 9.5],
    ])("keeps the controls' usual place on the left with %s", (_name, left, rightInset) => {
        expect(coveredFrames({ frames: null, corners: { ...CORNERS, left, right: rightInset, below: 32 } })).toEqual([DOTS]);
    });
});

describe('the stand-in for an older iPadOS', () => {
    const swift = readFileSync(join(__dirname, '../../modules/gaia-window-controls/ios/GaiaWindowControlsModule.swift'), 'utf8');
    const podspec = readFileSync(join(__dirname, '../../modules/gaia-window-controls/ios/GaiaWindowControls.podspec'), 'utf8');

    it('is read only in a Debug build', () => {
        const release = swift.replace(/^[ \t]*#if DEBUG\n[\s\S]*?^[ \t]*#else\n([\s\S]*?)^[ \t]*#endif\n/gm, '$1');
        expect(swift).toContain('UserDefaults.standard.string(forKey: "GaiaOlderWindowControls")');
        expect(release).toMatch(/static let older: String\? = \{\n\s*return nil\n\s*\}\(\)/);
        expect(release.replace(/^\s*\/\/\/.*$/gm, '')).not.toMatch(/GaiaOlderWindowControls|UserDefaults|CommandLine|ProcessInfo\.processInfo\.(arguments|environment)/);
        expect(release).not.toContain('#if');
    });

    it("doesn't have DEBUG set for other builds", () => {
        expect(podspec).not.toMatch(/DEBUG|SWIFT_ACTIVE_COMPILATION_CONDITIONS/);
    });
});
