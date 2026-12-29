// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** A change to a skill is allowed on its whole text, so all of it has been in view first. */

import { act, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';

import type { GaiaNotification } from '@webui/types/agent';
import { cutNoteKey, cutShort } from '@webui/utils/permissionPrompts.core';

import { useLocaleStore } from '@/state/locale';
import { prompt, shownWhenAllowed, SMALL_LARGE_TEXT, SMALLEST, thirty, USUAL, withApprovalPhone } from '@/test-support/approvalPhone';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('react-native/Libraries/Modal/Modal', () => ({
    __esModule: true,
    default: ({ children }: { children?: ReactNode }) => children ?? null,
}));

const review = (summary: string | undefined, more: Partial<GaiaNotification> = {}, args: Record<string, unknown> = {}) =>
    prompt('review_skill_suggestion', { id: 'delta', ...args }, { summary, ...more });
const CHANGE = ['Skill: release notes', 'Replace:', ...thirty((n) => `Old step ${n}`), 'With:', ...thirty((n) => `New step ${n}`)].join('\n');

describeNative('a review of a change to a skill', () => {
    withApprovalPhone();

    describe.each([
        ['on a usual phone', USUAL, 'en'],
        ['at 320 by 568 with large text', SMALL_LARGE_TEXT, 'en'],
        ['at 320 by 568 with the largest text, in Arabic', SMALLEST, 'ar'],
    ] as const)('%s', (_, phone, lang) => {
        beforeEach(() => act(async () => useLocaleStore.getState().setLocale(lang)));
        afterEach(() => act(async () => useLocaleStore.getState().setLocale('en')));

        it('is allowed only once its last line was in view', async () => {
            const { drawn, shown } = await shownWhenAllowed(review(CHANGE), phone);
            const lines = drawn.map(({ text }) => text);
            for (const line of CHANGE.split('\n')) expect(lines.some((text) => text.split('\n').includes(line))).toBe(true);
            const last = drawn.find(({ text }) => text.split('\n').includes('New step 30'))!;
            expect(shown).not.toBeNull();
            expect(shown).toBeGreaterThanOrEqual(last.bottom);
        });
    });

    it('is allowed at once when all of it shows', async () => {
        const { shown } = await shownWhenAllowed(review('Replace "a" with "b"'), USUAL);
        expect(shown).toBe(USUAL.view);
    });

    it('waits for the change itself, whatever its arguments hold', async () => {
        const args = { _exact_text: 'partial', code: 'ship()', command: 'make ship' };
        const { drawn, shown } = await shownWhenAllowed(review(CHANGE, {}, args), USUAL);
        const last = drawn.find(({ text }) => text.split('\n').includes('New step 30'))!;
        expect(drawn.some(({ text }) => text.includes('partial'))).toBe(false);
        expect(shown).toBeGreaterThanOrEqual(last.bottom);
    });

    it('keeps a text that reads like an email as it is', async () => {
        const mail = 'To: sam@example.com\nSubject: Notes\n\nBody';
        const { drawn } = await shownWhenAllowed(review(mail), USUAL);
        const lines = drawn.flatMap(({ text }) => text.split('\n'));
        expect(lines).toEqual(expect.arrayContaining(['To: sam@example.com', 'Subject: Notes', 'Body']));
    });

    it('offers no lasting answer', async () => {
        await shownWhenAllowed(review('Replace "a" with "b"', { alwaysScope: 'review_skill_suggestion' }), USUAL);
        expect(screen.getByTestId('perm-allow')).toBeTruthy();
        expect(screen.queryByTestId('perm-always')).toBeNull();
    });

    it.each([
        ['without its text', review(undefined)],
        ['with a blank text', review(' \n ')],
        ['that was cut', review(CHANGE, { argsTruncated: true })],
    ])('one %s can only be denied', async (_, p) => {
        expect(cutShort(p)).toBe(true);
        expect(cutNoteKey(p)).toBe('prompt.cutShort');
        const { shown } = await shownWhenAllowed(p, USUAL);
        expect(shown).toBeNull();
        expect(screen.queryByTestId('perm-allow')).toBeNull();
        expect(screen.getByTestId('perm-deny')).toBeTruthy();
    });
});
