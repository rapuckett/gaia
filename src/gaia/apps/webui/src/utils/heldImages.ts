// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { Translate } from '../i18n/translator';
import type { ImagesHeld } from '../types/api.gen';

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

/** The button that reads them: a file just added names who gets it, a changed one says Read again. */
export function heldImagesAction(held: ImagesHeld, t: Translate): string {
    if (held.state === 'changed' || held.state === 'changed_unread') return t('docs.held.readAgain');
    return t.compose((say) => say('docs.held.sendTo', { provider: held.provider || say('docs.held.someCloud') }));
}
