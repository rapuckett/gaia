// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { GaiaVoice, voiceAvailable } from '../../../modules/gaia-transport/voice';

import type { GaiaVoiceNative } from './voiceNative';

/** The native voice engine this build has, or null when it has none; voice mode is offered only with one. */
export const voiceEngine: GaiaVoiceNative | null = voiceAvailable ? GaiaVoice : null;
