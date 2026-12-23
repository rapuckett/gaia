// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { EYES_ANIMATIONS, EYES_CELL, EYES_COLUMNS, EYES_VARIANTS, type EyesState } from '@webui/components/gaiaEyesSheet';

export interface EyesPlan {
    animation: keyof typeof EYES_ANIMATIONS;
    start: number;
    frames: number;
    fps: number;
    loop: boolean;
    /** The frame shown while nothing plays: the whole picture under Reduce Motion, the rest pose otherwise. */
    pose: number;
    /** Reduce Motion: one still frame, no stepping. */
    still: boolean;
    /** `waiting` draws in the approval card's amber, everything else in the accent. */
    tone: 'idle' | 'waiting';
    duration: number;
}

/** How the sprite sheet plays `state`: its first variant, or its still pose under Reduce Motion. */
export function eyesPlan(state: EyesState, reduced: boolean): EyesPlan {
    const animation = EYES_VARIANTS[state][0];
    const a = EYES_ANIMATIONS[animation];
    return {
        animation,
        start: a.start,
        frames: a.frames,
        fps: a.fps,
        loop: a.loop,
        pose: a.pose,
        still: reduced,
        tone: state === 'wait' ? 'waiting' : 'idle',
        duration: Math.round((a.frames / a.fps) * 1000),
    };
}

/** Where cell `cell` of the sheet starts, in sheet pixels. */
export function cellOffset(cell: number): { x: number; y: number } {
    'worklet';
    return { x: (cell % EYES_COLUMNS) * EYES_CELL, y: Math.floor(cell / EYES_COLUMNS) * EYES_CELL };
}
