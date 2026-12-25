// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** The card for an image GAIA opened says who gets it in the UI's language; the PC words it only in English. */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PermissionPrompt } from '../PermissionPrompt';
import { translateBare } from '../../i18n/registry';
import { useChatStore } from '../../stores/chatStore';
import { useNotificationStore } from '../../stores/notificationStore';
import type { GaiaNotification } from '../../types/agent';

interface Card { shown: string | null; summary: string; note: string }
const { cards } = JSON.parse(readFileSync(path.resolve(__dirname, '../../../../../../../tests/fixtures/image_consent_cases.json'), 'utf8')) as { cards: Card[] };
const LOCALES = ['en', 'de', 'es-419', 'pt-BR', 'ar'] as const;

const plain = (text: string | null) => (text ?? '').replace(/[\u200e\u200f\u2060\u2066-\u2069\ue000-\uf8ff]/g, '').replace(/\u00a0/g, ' ');

function show({ summary, note }: Pick<Card, 'summary' | 'note'>, locale: string): HTMLElement {
    useChatStore.setState({ locale });
    useNotificationStore.getState().addNotification({
        id: 'p1', type: 'permission_request', agentId: 's', sessionId: 's', agentName: 'GAIA',
        title: '', message: '', timestamp: 1, read: false, dismissed: false, priority: 'high',
        tool: 'send_image_to_cloud', summary, toolArgs: { path: '/a.png', question: 'What is it?', _risk_note: note },
    } as GaiaNotification);
    render(<PermissionPrompt sessionId="s" />);
    return screen.getByRole('note');
}

/** The note in the chosen language alone: without the English a bracketed language adds. */
function own(note: HTMLElement): string {
    const copy = note.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('.i18n-gloss').forEach((el) => el.remove());
    return plain(copy.textContent).trim();
}

const clear = () => {
    cleanup();
    useChatStore.setState({ locale: 'en' });
    useNotificationStore.setState({ notifications: [] });
};
beforeEach(clear);
afterEach(clear);

describe('the note on the card for an image GAIA opened', () => {
    for (const locale of LOCALES) {
        it.each(cards)(`says it in ${locale} for $shown`, (card) => {
            const said = own(show(card, locale));
            const gets = card.shown ? translateBare(locale, 'prompt.image.gets', { provider: card.shown }) : translateBare(locale, 'prompt.image.unknown');
            expect(said).toBe(plain(`${gets} ${translateBare(locale, 'prompt.image.covers')}`));
            if (locale !== 'en') expect(said).not.toMatch(/gets the image|gets this image|Your answer covers/);
        });
    }

    it('brackets the English once in Arabic, the provider left to right', () => {
        const note = show(cards[0], 'ar');
        expect(note.querySelectorAll('.i18n-gloss')).toHaveLength(1);
        expect(note.querySelector('bdi[dir="ltr"]')).toHaveTextContent('Fireworks AI');
    });

    it('shows what GAIA asks about the image without opening Details', () => {
        show(cards[0], 'de');
        const asks = plain(screen.getByTestId('perm-image-question').textContent);
        expect(asks).toContain(translateBare('de', 'prompt.image.asks'));
        expect(asks).toContain('What is it?');
    });

    it("keeps the PC's own sentence when its wording is new to this app", () => {
        expect(own(show({ summary: 'Send it?', note: 'A model elsewhere gets it.' }, 'ar'))).toBe('A model elsewhere gets it.');
    });
});
