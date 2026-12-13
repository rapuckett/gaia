// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { MessageKey } from '@webui/i18n/registry';

import type { SpeechOs } from './speech';
import type { Availability, SpeechLanguage } from './speechTypes';

/** Where the message shows: above the composer, or in voice mode in place of the orb. */
export type SpeechPlace = 'dictation' | 'voiceMode';

/** `openSettings`: this app's page in the phone's Settings. `voiceSettings`: Settings › Voice. `close`: leave voice mode. `dismiss`: close the notice. */
export type SpeechAction = 'openSettings' | 'voiceSettings' | 'close' | 'dismiss';

export interface SpeechMessage {
    title: MessageKey;
    body: MessageKey;
    /** Fills `{language}` in the title or body. */
    language?: string;
    actions: SpeechAction[];
}

/**
 * What the phone says when it can't do speech on its own, and the buttons beside it; null when it can.
 * None of these mention the PC or a server: there is nothing to fall back to.
 */
export function speechMessage(availability: Availability, place: SpeechPlace, os: SpeechOs): SpeechMessage | null {
    if (availability.ok) return null;
    const leave: SpeechAction[] = place === 'dictation' ? ['dismiss'] : ['voiceSettings', 'close'];
    switch (availability.reason) {
        case 'language_not_on_device':
            return {
                title: 'mobileApp.voice.missing.title',
                body: os === 'android' ? 'mobileApp.voice.missing.android' : 'mobileApp.voice.missing.ios',
                language: availability.language,
                actions: leave,
            };
        case 'os_too_old':
            return { title: 'mobileApp.voice.oldOs.title', body: 'mobileApp.voice.oldOs.body', actions: leave };
        case 'no_permission':
            return { title: 'mobileApp.voice.noPermission.title', body: 'mobileApp.voice.noPermission.body', actions: ['openSettings', ...leave] };
        case 'restricted':
            return { title: 'mobileApp.voice.restricted.title', body: os === 'android' ? 'mobileApp.voice.restricted.body.android' : 'mobileApp.voice.restricted.body', actions: leave };
        case 'no_offline_voice':
            return {
                title: 'mobileApp.voice.noVoice.title',
                body: os === 'android' ? 'mobileApp.voice.noVoice.android' : 'mobileApp.voice.noVoice.ios',
                language: availability.language,
                actions: leave,
            };
    }
}

/** A language's name as the phone gives it, else its tag. */
export function languageName(tag: string, languages: readonly SpeechLanguage[] | undefined): string {
    return languages?.find((l) => l.tag === tag)?.name || tag;
}
