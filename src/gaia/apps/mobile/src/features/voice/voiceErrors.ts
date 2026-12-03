// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { MessageKey } from '@webui/i18n/registry';
import { VOICE_ERROR_TEXT, type VoiceRecovery } from '@webui/voice/errors';

import type { PhoneVoiceFailure } from '@/state/voice';

/** `pair`: open How to pair. `local`: switch chat to Local and try again. */
export type PhoneVoiceRecovery = VoiceRecovery | 'pair' | 'local';

type PhoneText = { title?: MessageKey; body?: MessageKey; action?: PhoneVoiceRecovery };

/**
 * The PC's error text, except where its words aren't true on a phone. Keys that only say "this PC" resolve to
 * their `mobileApp.yourPc.*` variants on their own; these are the ones whose meaning differs.
 */
function phoneText(code: PhoneVoiceFailure['code'], os: string): PhoneText {
    switch (code) {
        case 'mic_denied':
            return { body: os === 'android' ? 'mobileApp.mic.deniedAndroid' : 'mobileApp.mic.deniedIos', action: 'settings' };
        case 'mic_missing':
            return { body: 'mobileApp.voice.error.mic_missing.body' };
        case 'mic_busy':
            return { title: 'mobileApp.voice.error.mic_busy', body: 'mobileApp.voice.error.mic_busy.body' };
        case 'session_lost':
            return { title: 'mobileApp.voice.error.session_lost' };
        case 'cloud_model':
            return { action: 'local' };
        case 'needs_paired_pc':
            return { title: 'mobileApp.voice.needsPairedPc', body: 'mobileApp.voice.needsPairedPc.body', action: 'pair' };
        default:
            return {};
    }
}

export function voiceErrorText(code: PhoneVoiceFailure['code'], os: string): { title: MessageKey; body: MessageKey; action: PhoneVoiceRecovery } {
    const pc = code === 'needs_paired_pc' ? null : VOICE_ERROR_TEXT[code];
    const phone = phoneText(code, os);
    const title = phone.title ?? pc?.title;
    const body = phone.body ?? pc?.body;
    if (!title || !body) throw new Error(`No text for the voice error ${code}`);
    return { title, body, action: phone.action ?? pc?.action ?? 'retry' };
}
