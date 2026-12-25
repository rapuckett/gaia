// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Linking, Platform } from 'react-native';

import type { Translate } from '@/i18n/useT';
import { systemAlert } from '@/platform/systemPanels';

import { SUPPORT_EMAIL } from './privacyPolicy';

/** Lone surrogates, which can't be put in a link, become the replacement character. */
export const encodeMailText = (text: string): string => encodeURIComponent(text.replace(/[\uD800-\uDFFF]/gu, '\uFFFD').replace(/\n/g, '\r\n'));

/** A link that opens a draft to support in the person's mail app. */
export const mailtoLink = (subject: string, body: string): string => `mailto:${SUPPORT_EMAIL}?subject=${encodeMailText(subject)}&body=${encodeMailText(body)}`;

/** Opens the draft; a phone with no mail app is told so, shown the address and offered something to copy. */
export function openMailDraft(t: Translate, link: string, copy: { label: string; run: () => void }): void {
    Linking.openURL(link).catch((err: unknown) => {
        console.warn('No mail app took the draft', err instanceof Error ? err.name : typeof err);
        // react-native-web's Alert shows nothing.
        if (Platform.OS === 'web') {
            if (globalThis.confirm(`${t('mobileApp.answerReport.noMail')}\n\n${SUPPORT_EMAIL}\n\n${copy.label}`)) copy.run();
            return;
        }
        systemAlert(t('mobileApp.answerReport.noMail'), SUPPORT_EMAIL, [
            { text: t.bare('msg.editCancel'), style: 'cancel' },
            { text: copy.label, onPress: copy.run },
        ]);
    });
}
