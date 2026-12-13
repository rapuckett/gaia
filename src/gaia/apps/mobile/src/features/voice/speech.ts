// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext, useContext } from 'react';
import { Platform } from 'react-native';

import { GaiaSpeech as nativeSpeech, speechAvailable } from '../../../modules/gaia-speech';

import type { GaiaSpeech } from './speechTypes';

export type SpeechOs = 'ios' | 'android';

/** The phone's own speech module; null in a build without it (the web, or an older app). */
export const phoneSpeech: GaiaSpeech | null = speechAvailable ? nativeSpeech : null;

export interface SpeechInUse {
    speech: GaiaSpeech | null;
    /** Which phone's words to use for a fix: iOS and Android keep the setting in different places. */
    os: SpeechOs;
}

/** Lets a test or a gallery scene put a fake in place of the phone's speech, and pick the platform's words. */
export const SpeechOverride = createContext<SpeechInUse | null>(null);

export function useSpeech(): SpeechInUse {
    return useContext(SpeechOverride) ?? { speech: phoneSpeech, os: Platform.OS === 'android' ? 'android' : 'ios' };
}
