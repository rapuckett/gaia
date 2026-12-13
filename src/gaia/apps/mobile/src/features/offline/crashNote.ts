// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

export type CrashNoteKey =
    | 'mobileApp.offline.lastCrash.open'
    | 'mobileApp.offline.lastCrash.prefill'
    | 'mobileApp.offline.lastCrash.stream'
    | 'mobileApp.offline.lastCrash.unknown';

/** The caption for the step the last offline run stopped in; any step this build doesn't name reads as unknown. */
export function crashNoteKey(step: string): CrashNoteKey {
    switch (step) {
        case 'open':
            return 'mobileApp.offline.lastCrash.open';
        case 'prefill':
            return 'mobileApp.offline.lastCrash.prefill';
        case 'stream':
            return 'mobileApp.offline.lastCrash.stream';
        default:
            return 'mobileApp.offline.lastCrash.unknown';
    }
}
