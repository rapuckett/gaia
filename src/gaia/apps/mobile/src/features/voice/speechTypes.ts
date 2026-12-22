// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// The gaia-speech module owns these; the voice features import them from here.
export type {
    Availability,
    GaiaSpeech,
    SpeechEventName,
    SpeechEvents,
    SpeechLanguage,
    SpeechListenError,
    SpeechUnavailable,
    SpeechVoice,
    TalkBackBlocker,
} from '../../../modules/gaia-speech';
export { isSpeechUnavailable } from '../../../modules/gaia-speech';
