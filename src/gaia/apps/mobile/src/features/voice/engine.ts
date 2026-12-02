// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { GaiaVoiceNative } from './voiceNative';

/**
 * The native voice engine this build has, or null when it has none; voice mode is offered only with one.
 * Becomes `voiceAvailable ? GaiaVoice : null` from `modules/gaia-transport/voice` once that module ships.
 */
export const voiceEngine: GaiaVoiceNative | null = null;
