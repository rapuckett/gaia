// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { MessageKey } from '@webui/i18n/registry';

import { VoiceNotInBuild, VoiceStepTimeout } from './voiceSteps';

export interface StartFailureText {
    title: MessageKey;
    body: MessageKey;
    /** The technical reason, for the details line. */
    detail: string;
    /** Trying again can help. */
    retry: boolean;
}

/** What a mic or voice tap says when it couldn't start: no module in this build, a call that hung, or the phone's error. */
export function startFailureText(err: unknown, place: 'dictation' | 'voiceMode'): StartFailureText {
    const detail = err instanceof Error ? err.message : String(err);
    if (err instanceof VoiceNotInBuild) return { title: 'mobileApp.voice.notInBuild.title', body: 'mobileApp.voice.noModule', detail, retry: false };
    if (err instanceof VoiceStepTimeout) return { title: 'mobileApp.voice.timeout.title', body: 'mobileApp.voice.retryHint', detail, retry: true };
    return place === 'dictation'
        ? { title: 'voice.error.bad_request', body: 'voice.error.bad_request.body', detail, retry: true }
        : { title: 'mobileApp.voice.startFailed.title', body: 'mobileApp.voice.retryHint', detail, retry: true };
}
