// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** The native voice engine's contract, as voice mode uses it; `fakeVoiceNative.ts` plays it in tests and the gallery. */
export type {
    GaiaVoiceNative,
    MicPermission,
    VoiceClosed,
    VoiceEventName,
    VoiceEvents,
    VoiceLevel,
    VoiceOpen,
    VoicePauseReason,
    VoicePaused,
    VoicePlayback,
    VoiceServerMessage,
} from '../../../modules/gaia-transport/voice';
