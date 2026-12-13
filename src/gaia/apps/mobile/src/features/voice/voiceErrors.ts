// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { MessageKey } from '@webui/i18n/registry';
import { VOICE_ERROR_TEXT, type VoiceRecovery } from '@webui/voice/errors';
import type { VoiceFailure } from '@webui/voice/protocol';

type PhoneText = { title?: MessageKey; body?: MessageKey };

/**
 * The PC's error text, except where its words aren't true on a phone, whose own recognizer and voice do the work.
 * Keys that only say "this PC" resolve to their `mobileApp.yourPc.*` variants on their own; these are the ones whose meaning differs.
 */
function phoneText(code: VoiceFailure['code'], os: string): PhoneText {
    switch (code) {
        case 'mic_denied':
            return { body: os === 'android' ? 'mobileApp.mic.deniedAndroid' : 'mobileApp.mic.deniedIos' };
        case 'mic_missing':
            return { body: 'mobileApp.voice.error.mic_missing.body' };
        case 'mic_busy':
            return { title: 'mobileApp.voice.error.mic_busy', body: 'mobileApp.voice.error.mic_busy.body' };
        case 'session_lost':
            return { title: 'mobileApp.voice.error.session_lost' };
        case 'asr_failed':
            return { body: 'mobileApp.voice.error.asr_failed.body' };
        default:
            return {};
    }
}

/** The card's words for a failure; the phone's can't-run-here reasons have their own screen (VoiceUnavailable). */
export function voiceErrorText(code: VoiceFailure['code'], os: string): { title: MessageKey; body: MessageKey; action: VoiceRecovery } {
    const pc = VOICE_ERROR_TEXT[code];
    const phone = phoneText(code, os);
    return { title: phone.title ?? pc.title, body: phone.body ?? pc.body, action: code === 'mic_denied' ? 'settings' : pc.action };
}
