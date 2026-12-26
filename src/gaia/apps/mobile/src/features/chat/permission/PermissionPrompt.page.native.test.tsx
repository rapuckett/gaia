// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Dimensions, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { GaiaNotification } from '@webui/types/agent';
import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

import { translator } from '@/i18n/useT';
import { useLocaleStore } from '@/state/locale';
import { prompt, withApprovalPhone } from '@/test-support/approvalPhone';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { FULL_SCREEN_SETTLE_MS, PermissionPrompt } from './PermissionPrompt';
import { moreLines } from './PreviewBox';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

jest.mock('react-native/Libraries/Modal/Modal', () => ({
    __esModule: true,
    default: ({ children }: { children?: ReactNode }) => children ?? null,
}));

const COMMAND = prompt('run_shell_command', { command: 'git status --short' });
const CARDS: [string, GaiaNotification][] = [
    ['command', COMMAND],
    ['connector', prompt('mcp_github_create_issue', { title: 'Harbor' })],
    ['file', prompt('write_file', { file_path: '/srv/a.txt', content: 'hi' })],
    ['email', prompt('send_email', { _exact_text: 'From: a@example.com\nTo: b@example.com\nSubject: Hi\n\nHello' })],
];
const WINDOWS: [string, number, number, number][] = [
    ['320 by 568 at 2x', 320, 568, 2],
    ['320 by 568 at 3.1x', 320, 568, 3.1],
    ['375 by 667 at 3.1x', 375, 667, 3.1],
    ['667 by 375 at 2x', 667, 375, 2],
];

const onAnswer = jest.fn();
const allowableRef: { current: (() => string | null) | null } = { current: null };
const wait = (ms = APPROVAL_ARM_MS + 50) => act(async () => { jest.advanceTimersByTime(ms); });
const at = (id: string, height: number, y = 0) => fireEvent(screen.getAllByTestId(id)[0], 'layout', { nativeEvent: { layout: { x: 0, y, width: 300, height } } });
const content = (height: number) => fireEvent(screen.getByTestId('perm-modal-scroll'), 'contentSizeChange', 300, height);
const window = (height: number) => at('perm-modal', height);
const inBar = () => JSON.stringify(screen.toJSON()).split('"testID":"perm-modal-bar"')[1].includes('"testID":"perm-deny"');
const order = (first: string, second: string) => {
    const tree = JSON.stringify(screen.toJSON());
    return tree.indexOf(`"testID":"${first}"`) < tree.indexOf(`"testID":"${second}"`);
};

/** The full-screen page, measured: a request `pinned` points tall in a window `height` points tall. */
async function open(p: GaiaNotification, height: number, pinned: number, [width, scale] = [320, 2]) {
    await act(async () => Dimensions.set({ window: { width, height, fontScale: scale, scale: 2 } }));
    await render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width, height }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>
                <SheetHost>
                    <PermissionPrompt prompt={p} maxHeight={120} onAnswer={onAnswer} allowableRef={allowableRef} />
                </SheetHost>
            </ThemeProvider>
        </SafeAreaProvider>,
    );
    await at('perm-head', 48);
    await at('perm-answers', 260);
    await fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 300, 1200);
    await wait(FULL_SCREEN_SETTLE_MS);
    await window(height);
    await at('perm-modal-scroll', height - 60);
    await at('perm-page-heading', 40);
    await measureRequest(pinned);
}

async function measureRequest(pinned: number) {
    for (const node of screen.queryAllByTestId(/^perm-(lead-|args-box$|other-args$)/)) await fireEvent(node, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 20 } } });
    await fireEvent(screen.getByTestId('perm-preview-row', { includeHiddenElements: true }), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 20 } } });
    await at('perm-preview-content', pinned - 40);
    await at('perm-preview-scroll', pinned - 40);
    await fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 300, pinned - 40);
    await at('perm-modal-pinned', pinned);
    await at('perm-page-notes', 50);
    await at('perm-page-hint', 20);
    await at('perm-page-answer-once', 50);
    await at('perm-page-answer-deny', 50);
    await at('perm-timer-note', 30);
    await at('perm-timer', 20);
}

const press = async (id: string) => {
    onAnswer.mockClear();
    await fireEvent.press(screen.getByTestId(id));
    return onAnswer.mock.calls.length > 0;
};

describeNative('the full-screen approval, by what fits', () => {
    withApprovalPhone();
    afterEach(() => act(async () => useLocaleStore.getState().setLocale('en')));

    describe.each(['en', 'de', 'ar'] as const)('in %s', (lang) => {
        beforeEach(() => act(async () => useLocaleStore.getState().setLocale(lang)));

        describe.each(WINDOWS)('at %s', (_, width, height, scale) => {
            it.each(CARDS)('a %s card that fits has both answers on the page', async (_name, p) => {
                // The window as tall as the request needs: the measured heights decide, not the screen's name.
                await open(p, height, 80, [width, scale]);
                await window(Math.max(height, 600));
                expect(inBar()).toBe(false);
                expect(screen.getAllByTestId('perm-deny')).toHaveLength(1);
                expect(order('perm-allow', 'perm-deny')).toBe(true);
                expect(order('perm-deny', 'perm-timer-note')).toBe(true);
                expect(screen.getByTestId('perm-timer')).not.toHaveTextContent(/·/);
                expect(screen.getByTestId('perm-timer').props.numberOfLines).toBe(lang === 'ar' ? 2 : 1); // Arabic adds its English line.
                await wait();
                expect(await press('perm-deny')).toBe(true);
            });

            it.each(CARDS)('a %s card that has to scroll keeps Deny in the bar', async (_name, p) => {
                await open(p, height, height, [width, scale]);
                await content(2 * height);
                expect(inBar()).toBe(true);
                expect(screen.getAllByTestId('perm-deny')).toHaveLength(1);
                expect(screen.getByTestId('perm-timer')).not.toHaveTextContent(/·/);
                expect(order('perm-allow', 'perm-timer-note')).toBe(true);
                expect(screen.getByTestId('perm-modal-fade', { includeHiddenElements: true })).toBeTruthy();
                await wait();
                expect(await press('perm-deny')).toBe(true);
            });
        });
    });

    it('takes the one-screen layout only with room to spare, and keeps it until the request no longer fits', async () => {
        await open(COMMAND, 250, 100);
        expect(inBar()).toBe(true);
        let enters = 250;
        while (inBar() && enters < 900) await window((enters += 1));
        let leaves = enters;
        while (!inBar() && leaves > 250) await window((leaves -= 1));
        expect(enters - leaves).toBeGreaterThan(8);
        await window(leaves);
        await window(enters - 1);
        expect(inBar()).toBe(true);
        await window(enters);
        expect(inBar()).toBe(false);
    });

    it('starts the wait over when the layout changes, for both answers', async () => {
        await open(COMMAND, 400, 100);
        expect(inBar()).toBe(true);
        await wait();
        await wait();
        expect(await press('perm-allow')).toBe(true);
        await window(800);
        // A taller window: a taller page, as the phone would say.
        await at('perm-modal-scroll', 740);
        await measureRequest(100);
        expect(inBar()).toBe(false);
        expect(await press('perm-allow')).toBe(false);
        expect(await press('perm-deny')).toBe(false);
        await wait();
        expect(await press('perm-allow')).toBe(true);
        expect(await press('perm-deny')).toBe(true);
    });

    it('moves nothing into the page once a finger has moved it, and still moves Deny to the bar when it must', async () => {
        await open(COMMAND, 250, 100);
        await fireEvent(screen.getByTestId('perm-modal-scroll'), 'scrollBeginDrag', { nativeEvent: { contentOffset: { x: 0, y: 0 } } });
        await window(800);
        expect(inBar()).toBe(true);
    });

    it('moves Deny back to the bar when a finger-moved page stops fitting', async () => {
        await open(COMMAND, 800, 100);
        expect(inBar()).toBe(false);
        await fireEvent(screen.getByTestId('perm-modal-scroll'), 'scrollBeginDrag', { nativeEvent: { contentOffset: { x: 0, y: 0 } } });
        await window(250);
        expect(inBar()).toBe(true);
    });

    it('keeps the warnings before Allow in both layouts', async () => {
        const hidden = prompt('run_shell_command', { command: 'echo \u202Ehi' });
        await open(hidden, 250, 100);
        expect(order('perm-hidden-note', 'perm-allow')).toBe(true);
        await window(900);
        expect(inBar()).toBe(false);
        expect(order('perm-hidden-note', 'perm-allow')).toBe(true);
    });

    it('does not count what is under the bottom fade as in view', async () => {
        await open(COMMAND, 360, 200);
        // The request ends a few points above the bar, with more of the page below it.
        await at('perm-modal-scroll', 265);
        await content(900);
        await measureRequest(200);
        await wait();
        await wait();
        expect(allowableRef.current?.()).toBeNull();
        await content(265);
        await measureRequest(200);
        await wait();
        await wait();
        expect(allowableRef.current?.()).not.toBeNull();
    });
});

describeNative('an early tap on the full-screen page', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        onAnswer.mockClear();
    });
    afterEach(() => jest.useRealTimers());

    it.each([['on the page', 900, 100], ['in the bar', 320, 400]])('leaves "Read it first" up for 1.5 seconds with Deny %s, moving nothing', async (_, height, pinned) => {
        await open(COMMAND, height, pinned);
        const line = () => screen.queryByTestId('perm-arming-wait', { includeHiddenElements: true });
        const bar = inBar();
        await press('perm-deny');
        await press('perm-allow');
        await wait(1500);
        expect(line()).not.toBeNull();
        expect(inBar()).toBe(bar);
        expect(onAnswer).not.toHaveBeenCalled();
    });
});

describeNative('the count of lines below the box', () => {
    it.each([
        ['ar', 1, '… سطر آخر'],
        ['ar', 2, '… سطران آخران'],
        ['ar', 5, '… 5 أسطر أخرى'],
        ['ar', 11, '… 11 سطرًا آخر'],
        ['ar', 100, '… 100 سطر آخر'],
        ['en', 1, '… 1 more line'],
        ['en', 2, '… 2 more lines'],
        ['de', 1, '… 1 weitere Zeile'],
        ['de', 2, '… 2 weitere Zeilen'],
    ])('reads in %s for %i', (lang, n, words) => {
        expect(moreLines(translator(lang), n)).toBe(words);
    });
});
