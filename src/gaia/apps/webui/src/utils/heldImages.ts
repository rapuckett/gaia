// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { Translate } from '../i18n/translator';
import type { DocumentResponse, ImagesHeld } from '../types/api.gen';
import { cutAtEnd } from './format';

const SENTENCE = {
    added: 'docs.held.added',
    added_unread: 'docs.held.addedUnread',
    changed: 'docs.held.changed',
    changed_unread: 'docs.held.changedUnread',
} as const;

/** The images of a document that weren't read; null once it failed for another reason, which its row then says. */
export function heldImagesOf(doc: Pick<DocumentResponse, 'images_held' | 'indexing_status' | 'error_kind'> | null | undefined): ImagesHeld | null {
    if (!doc?.images_held) return null;
    return doc.indexing_status === 'failed' && doc.error_kind !== 'images_withheld' ? null : doc.images_held;
}

/** Whether a model on this PC reads images now, so nobody has to agree to anything. */
export const readHere = (held: ImagesHeld): boolean => held.reader === 'this_pc';

/** Whether the images only wait, with nothing wrong: read on this PC, and not failed there. */
export const onlyWaits = (held: ImagesHeld): boolean => readHere(held) && (!held.failed || readsSoon(held));

/** Whether GAIA is about to read them on this PC by itself, so there is nothing to press. */
export const readsSoon = (held: ImagesHeld): boolean => readHere(held) && !!held.reads_soon;

/** Why a document's images weren't read, naming who they would go to. */
export function heldImagesText(held: ImagesHeld, t: Translate): string {
    if (readHere(held)) return t(readsSoon(held) ? 'docs.held.soon' : held.failed ? 'docs.held.failed' : 'docs.held.here');
    return t.compose((say) => say(held.failed ? 'docs.held.failedCloud' : SENTENCE[held.state], { provider: held.provider || say('docs.held.someCloud') }));
}

/** The most of a provider's name a button shows; its title and the sentence above have it whole. */
export const BUTTON_NAME_CHARS = 40;

/** Whether the button is the first yes to that provider for this file, rather than reading it again. */
export const asksToSend = (held: ImagesHeld): boolean =>
    !readHere(held) && (held.failed ? !held.agreed : held.state === 'added' || held.state === 'added_unread');

/** The button that reads them, or null when GAIA can't name who would get them: nobody can agree to that. */
export function heldImagesAction(held: ImagesHeld, t: Translate): { label: string; full: string } | null {
    if (!held.provider && !readHere(held)) return null;
    if (!asksToSend(held)) return { label: t('docs.held.readAgain'), full: t('docs.held.readAgain') };
    return {
        label: t('docs.held.sendTo', { provider: cutAtEnd(held.provider!, BUTTON_NAME_CHARS) }),
        full: t('docs.held.sendTo', { provider: held.provider! }),
    };
}

/** The link shown instead of that button, named after the setting it opens. */
export function openVisionSettingText(t: Translate): string {
    return t.compose((say) => say('docs.held.openSetting', { setting: say('setup.job.vision') }));
}
