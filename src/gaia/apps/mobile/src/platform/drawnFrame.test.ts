// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Platform } from 'react-native';

const mockUi: (() => void)[] = [];
jest.mock('react-native-worklets', () => ({
    scheduleOnUI: (work: () => void) => void mockUi.push(work),
    scheduleOnRN: (work: () => void) => work(),
}));

const { onDrawnFrame } = jest.requireActual<typeof import('./drawnFrame')>('./drawnFrame');

let frames: Map<number, () => void>;
const frame = () => {
    const now = [...frames.values()];
    frames.clear();
    now.forEach((run) => run());
};
const real = { requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame };
beforeEach(() => {
    frames = new Map();
    mockUi.length = 0;
    let id = 0;
    globalThis.requestAnimationFrame = ((run: () => void) => (frames.set(++id, run), id)) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = ((it: number) => void frames.delete(it)) as typeof cancelAnimationFrame;
});
afterEach(() => Object.assign(globalThis, real));

/** What happens between one of this thread's frames and the next: the UI thread takes its work. */
const uiTurn = () => mockUi.splice(0).forEach((work) => work());

describe('onDrawnFrame', () => {
    it('reports a frame drawn after what was committed was handed over, once', () => {
        const drawn = jest.fn();
        onDrawnFrame(drawn);
        expect(drawn).not.toHaveBeenCalled();
        frame();
        if (Platform.OS !== 'web') {
            expect(mockUi).toHaveLength(1);
            uiTurn();
        }
        expect(drawn).not.toHaveBeenCalled();
        // The UI thread's next frame may lay the views out only after its callbacks.
        if (Platform.OS !== 'web') {
            frame();
            expect(drawn).not.toHaveBeenCalled();
        }
        frame();
        expect(drawn).toHaveBeenCalledTimes(1);
        frame();
        uiTurn();
        expect(drawn).toHaveBeenCalledTimes(1);
    });

    it.each([0, 1, 2])('reports nothing once called off after %i frames', (n) => {
        const drawn = jest.fn();
        const stop = onDrawnFrame(drawn);
        for (let i = 0; i < n && !(Platform.OS === 'web' && i > 0); i++) {
            frame();
            uiTurn();
        }
        stop();
        for (let i = 0; i < 3; i++) {
            frame();
            uiTurn();
        }
        expect(drawn).not.toHaveBeenCalled();
    });
});
