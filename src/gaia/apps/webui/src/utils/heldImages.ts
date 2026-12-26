// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { Translate } from '../i18n/translator';
import type { ImagesHeld } from '../types/api.gen';
import { cutAtEnd } from './format';

const SENTENCE = {
    added: 'docs.held.added',
    added_unread: 'docs.held.addedUnread',
    changed: 'docs.held.changed',
    changed_unread: 'docs.held.changedUnread',
} as const;

/** Why a document's images weren't read, naming who they would go to. */
export function heldImagesText(held: ImagesHeld, t: Translate): string {
    return t.compose((say) => say(SENTENCE[held.state], { provider: held.provider || say('docs.held.someCloud') }));
}

/** The most of a provider's name a button shows; its title and the sentence above have it whole. */
const BUTTON_NAME_CHARS = 40;

/** Whether the button sends a file just added, rather than reading a changed one again. */
export const sendsAdded = (held: ImagesHeld): boolean => held.state === 'added' || held.state === 'added_unread';

/** The button that reads them, or null when GAIA can't name who would get them: nobody can agree to that. */
export function heldImagesAction(held: ImagesHeld, t: Translate): { label: string; full: string } | null {
    if (!held.provider) return null;
    if (!sendsAdded(held)) return { label: t('docs.held.readAgain'), full: t('docs.held.readAgain') };
    return {
        label: t('docs.held.sendTo', { provider: cutAtEnd(held.provider, BUTTON_NAME_CHARS) }),
        full: t('docs.held.sendTo', { provider: held.provider }),
    };
}

/** The link shown instead of that button, named after the setting it opens. */
export function openVisionSettingText(t: Translate): string {
    return t.compose((say) => say('docs.held.openSetting', { setting: say('setup.job.vision') }));
}
