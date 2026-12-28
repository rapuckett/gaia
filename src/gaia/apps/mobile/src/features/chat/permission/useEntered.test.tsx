// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act } from 'react';
import { Platform } from 'react-native';
import { createRoot } from 'test-renderer';

import { APPROVAL_ARM_CAP_MS } from '@webui/utils/permissionPrompts.core';

const { CARD_FADE_MS, useEntered } = jest.requireActual<typeof import('./useEntered')>('./useEntered');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mockReduced = false;
jest.mock('@/ui/motion/useMotion', () => ({ useMotion: () => ({ reduced: mockReduced, enter: () => ({ duration: mockReduced ? 120 : 200 }) }) }));
let mockFrames: (() => void)[] = [];
jest.mock('@/platform/drawnFrame', () => ({
    onDrawnFrame: (drawn: () => void) => {
        mockFrames.push(drawn);
        return () => {};
    },
}));

let entered: boolean | undefined;
function Probe() {
    const now = useEntered();
    // eslint-disable-next-line react-hooks/globals
    entered = now;
    return null;
}
const mount = () => act(async () => createRoot().render(<Probe />));
const pass = (ms: number) => act(() => jest.advanceTimersByTime(ms));
const draw = () => act(() => mockFrames.splice(0).forEach((drawn) => drawn()));

beforeEach(() => {
    jest.useFakeTimers();
    mockReduced = false;
    mockFrames = [];
});
afterEach(() => jest.useRealTimers());

const fade = Platform.OS === 'android' ? 200 : CARD_FADE_MS;

it('the card has entered once its fade has run from its first drawn frame', async () => {
    await mount();
    pass(500);
    draw();
    pass(fade - 1);
    expect(entered).toBe(false);
    pass(1);
    expect(entered).toBe(true);
});

it('or in time without one, and not after all when the frame comes later', async () => {
    await mount();
    pass(APPROVAL_ARM_CAP_MS + fade);
    expect(entered).toBe(true);
    draw();
    expect(entered).toBe(false);
    pass(fade);
    expect(entered).toBe(true);
});

it('and under Reduce Motion once what fade there is has run', async () => {
    mockReduced = true;
    await mount();
    expect(entered).toBe(Platform.OS !== 'android');
    draw();
    pass(120);
    expect(entered).toBe(true);
});
