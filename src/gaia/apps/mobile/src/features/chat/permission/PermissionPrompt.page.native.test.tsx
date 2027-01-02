// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useState, type ReactNode } from 'react';
import { AccessibilityInfo, Dimensions, Platform, ScrollView } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { GaiaNotification } from '@webui/types/agent';
import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

import { translator } from '@/i18n/useT';
import { useLocaleStore } from '@/state/locale';
import { prompt, withApprovalPhone } from '@/test-support/approvalPhone';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { motion } from '@/ui/tokens/generated';

import { FULL_SCREEN_SETTLE_MS, PermissionPrompt } from './PermissionPrompt';
import { moreLines } from './PreviewBox';
import { CONTENT_ARM_MS } from './useApprovalArm';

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
    for (const node of screen.queryAllByTestId(/^perm-(lead-|placed$|args-box$|other-args$)/)) await fireEvent(node, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 20 } } });
    await fireEvent(screen.getByTestId('perm-preview-row', { includeHiddenElements: true }), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 20 } } });
    await at('perm-preview-content', pinned - 40);
    await at('perm-preview-scroll', pinned - 40);
    await fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 300, pinned - 40);
    await at('perm-modal-pinned', pinned);
    await at('perm-page-notes', 50);
        await at('perm-page-answer-once', 50);
    await at('perm-page-answer-deny', 50);
    if (screen.queryByTestId('perm-timer-note')) await at('perm-timer-note', 30);
    await timeLaidOut();
}

/** The time takes 20 points, and 50 with the sentence beside it: as much as the two apart. */
async function timeLaidOut() {
    const time = screen.queryByTestId('perm-timer');
    if (time) await at('perm-timer', time.children.join('').includes('\u00b7') ? 50 : 20);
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
                expect(order('perm-deny', 'perm-timer')).toBe(true);
                expect(screen.getByTestId('perm-timer')).toHaveTextContent(/·/);
                expect(screen.queryByTestId('perm-timer-note')).toBeNull();
                await wait();
                expect(await press('perm-deny')).toBe(true);
            });

            it.each(CARDS)('a %s card that has to scroll keeps Deny in the bar', async (_name, p) => {
                await open(p, height, height, [width, scale]);
                await at('perm-modal-scroll', 150);
                await measureRequest(height);
                await content(2 * height);
                expect(inBar()).toBe(true);
                expect(screen.getByTestId('perm-timer').props.numberOfLines).toBe(lang === 'ar' ? 2 : 1); // Arabic adds its English line.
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
        expect(order('perm-show-details', 'perm-hidden-note')).toBe(true);
        expect(order('perm-preview-box', 'perm-hidden-note')).toBe(true);
        expect(order('perm-hidden-note', 'perm-allow')).toBe(true);
        await window(900);
        expect(inBar()).toBe(false);
        expect(order('perm-show-details', 'perm-hidden-note')).toBe(true);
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

describeNative('what the full-screen page says about its deadline', () => {
    withApprovalPhone();
    const LONG = prompt('run_shell_command', { command: Array.from({ length: 60 }, (_, i) => `echo ${i + 1}`).join('\n') });
    const within = (id: string, inside: string) => {
        for (let node = screen.queryByTestId(id)?.parent; node; node = node.parent) if (node.props.testID === inside) return true;
        return false;
    };
    const place = () => (within('perm-timer', 'perm-page-answers') ? 'page' : within('perm-timer', 'perm-modal-bar') ? 'bar' : 'nowhere');
    const TOGETHER = /left · Denied automatically when the time runs out$/;
    const together = () => {
        expect(screen.getByTestId('perm-timer')).toHaveTextContent(TOGETHER);
        expect(screen.queryByTestId('perm-timer-note')).toBeNull();
        expect(order('perm-deny', 'perm-timer')).toBe(true);
    };
    const apart = () => {
        expect(screen.getByTestId('perm-timer')).not.toHaveTextContent(/·/);
        expect(place()).toBe('bar');
        expect(screen.getByTestId('perm-timer-note')).toHaveTextContent(/Denied automatically/);
    };
    /** The page's scroller as tall as given, in a window that much taller than its bar. */
    const region = async (height: number) => {
        await window(height + 60);
        await at('perm-modal-scroll', height);
    };

    it('is one line under Deny on the page, where the whole request fits', async () => {
        await open(COMMAND, 800, 100);
        expect(inBar()).toBe(false);
        together();
        expect(place()).toBe('page');
    });

    it('is one line under a pinned Deny, where only the box scrolls', async () => {
        await open(LONG, 700, 1200);
        expect(inBar()).toBe(true);
        together();
        expect(place()).toBe('bar');
    });

    it('goes with the page where that scrolls, and leaves the time with Deny', async () => {
        await open(LONG, 700, 1200);
        await region(180);
        expect(inBar()).toBe(true);
        apart();
    });

    it('stays where it was put as the page opened, though the page comes to scroll', async () => {
        await open(COMMAND, 800, 100);
        await wait();
        await region(180);
        expect(inBar()).toBe(true);
        together();
        await region(740);
        together();
    });

    it('stays where it was put as the page opened, though the page comes to fit', async () => {
        await open(COMMAND, 240, 100);
        await region(150);
        await wait();
        apart();
        await region(740);
        expect(inBar()).toBe(false);
        apart();
    });

    it.each([100, 400, 1200])('settles at every height of the page, for a request %i points tall', async (tall) => {
        await open(LONG, 700, tall);
        const ends = new Set<string>();
        for (let height = 150; height <= 1500; height += 30) {
            // A window of another size, so the page chooses again.
            await act(async () => Dimensions.set({ window: { width: 320, height, fontScale: 2, scale: 2 } }));
            await region(height);
            const states: string[] = [];
            for (let i = 0; i < 5; i++) {
                await measureRequest(tall);
                states.push(`${inBar() ? 'pinned' : 'on the page'}, ${screen.queryByTestId('perm-timer-note') ? 'apart' : 'together'}`);
            }
            expect([height, states.slice(2)]).toEqual([height, Array(3).fill(states[2])]);
            ends.add(states[2]!);
        }
        expect([...ends].at(0)).toBe('pinned, apart');
        expect(ends).not.toContain('on the page, apart');
        if (tall === 100) expect([...ends].at(-1)).toBe('on the page, together');
        else expect(ends).toContain('pinned, together');
        // 46 heights take about 2 s alone, and over 5 s on a busy machine.
    }, 20_000);

    it('is placed anew for another text size', async () => {
        await open(COMMAND, 240, 100);
        await region(150);
        await wait();
        await region(740);
        apart();
        await act(async () => Dimensions.set({ window: { width: 320, height: 240, fontScale: 1, scale: 2 } }));
        await measureRequest(100);
        together();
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

/** Heights fed to the page, so the place of each part can be added up. */
const HEIGHTS: Record<string, number> = { 'perm-page-answer-once': 50, 'perm-page-answer-always': 90, 'perm-everywhere': 40, 'perm-page-answer-deny': 50, 'perm-timer-note': 30 };

describeNative('the order of the answers on the full-screen page', () => {
    const LASTING = prompt('run_shell_command', { command: 'git status --short' }, { alwaysScope: 'run_shell_command:cmd:git status --short' });
    beforeEach(() => {
        jest.useFakeTimers();
        onAnswer.mockClear();
    });
    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    function Kept({ p, more }: { p: GaiaNotification; more?: object }) {
        const [everywhere, setEverywhere] = useState(false);
        return <PermissionPrompt prompt={p} maxHeight={120} onAnswer={onAnswer} everywhere={everywhere} onEverywhere={setEverywhere} {...more} />;
    }
    const tree = (p: GaiaNotification, height: number, more?: object, scale = 2) => (
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider key={scale}>
                <SheetHost>
                    <Kept p={p} more={more} />
                </SheetHost>
            </ThemeProvider>
        </SafeAreaProvider>
    );
    const answersLaidOut = async (note = true) => {
                await at('perm-page-answer-once', 50);
        await at('perm-page-answer-always', 90);
        await fireEvent(screen.getByTestId('perm-everywhere').parent!, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 40 } } });
        await at('perm-page-answer-deny', 50);
        if (note) {
            if (screen.queryByTestId('perm-timer-note')) await at('perm-timer-note', 30);
            await timeLaidOut();
        }
    };
    const show = async (p: GaiaNotification, height: number, pinned: number, more?: object, note = true) => {
        await act(async () => Dimensions.set({ window: { width: 390, height, fontScale: 2, scale: 2 } }));
        await render(tree(p, height, more));
        await at('perm-head', 48);
        await at('perm-answers', 400);
        await fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 300, 1200);
        await wait(FULL_SCREEN_SETTLE_MS);
        await window(height);
        await at('perm-modal-scroll', height - 60);
        await at('perm-page-heading', 40);
        await measureRequest(pinned);
        await answersLaidOut(note);
    };
    const IDS = /"testID":"(perm-page-answer-once|perm-page-answer-always|perm-everywhere|perm-page-answer-deny|perm-timer-note|perm-timer)"/g;
    /** What the page holds under the notes, in order, and whether Deny is in the bar. */
    const onPage = () => {
        const json = JSON.stringify(screen.toJSON());
        const page = json.slice(json.indexOf('"testID":"perm-page-answers"'), json.indexOf('"testID":"perm-modal-bar"'));
        // The sentence, alone or beside the time.
        return [...page.matchAll(IDS)].map((m) => (m[1] === 'perm-timer' ? 'perm-timer-note' : m[1]));
    };
    /** Each part's top and bottom, from the top of the answers. */
    const places = () => {
        let y = 0;
        return Object.fromEntries(onPage().map((id) => [id, [y, (y += HEIGHTS[id])]]));
    };
    const ONE = ['perm-page-answer-once', 'perm-page-answer-always', 'perm-everywhere', 'perm-page-answer-deny', 'perm-timer-note'];
    const SCROLLING = ONE.filter((id) => id !== 'perm-page-answer-deny');
    const ALLOWING = ['perm-page-answer-once', 'perm-page-answer-always', 'perm-everywhere'];
    /** Nothing that allows, nor Keep, is where Deny was on the page. */
    const nothingWhereDenyWas = (was: number[]) => {
        const now = places();
        for (const id of ALLOWING) expect(now[id][1] <= was[0] || now[id][0] >= was[1]).toBe(true);
    };

    it('is Allow once, Always allow, Keep, Deny, then the sentence, fitting or scrolling', async () => {
        await show(LASTING, 900, 100);
        expect(onPage()).toEqual(ONE);
        await window(320);
        await at('perm-modal-scroll', 260);
        expect(onPage()).toEqual(SCROLLING);
        expect(inBar()).toBe(true);
    });

    it('keeps what allows clear of where Deny was when an error after Deny forces the switch', async () => {
        await show(LASTING, 620, 100);
        expect(onPage()).toEqual(ONE);
        const was = places()['perm-page-answer-deny'];
        await screen.rerender(tree(LASTING, 620, { error: 'The PC did not take it.' }));
        await fireEvent(screen.getByText('The PC did not take it.').parent!, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 200 } } });
        await at('perm-modal-scroll', 560);
        expect(inBar()).toBe(true);
        expect(onPage()).toEqual(SCROLLING);
        nothingWhereDenyWas(was);
    });

    it('keeps the order when new content under the same id makes it scroll', async () => {
        await show(LASTING, 900, 100);
        const was = places()['perm-page-answer-deny'];
        await screen.rerender(tree({ ...LASTING, toolArgs: { command: 'git log\n'.repeat(60) } }, 900));
        await at('perm-modal-pinned', 700);
        expect(inBar()).toBe(true);
        nothingWhereDenyWas(was);
    });

    it('keeps the order when larger text makes it scroll', async () => {
        await show(LASTING, 900, 100);
        const was = places()['perm-page-answer-deny'];
        await act(async () => Dimensions.set({ window: { width: 390, height: 900, fontScale: 3.1, scale: 2 } }));
        await at('perm-page-heading', 700);
        expect(inBar()).toBe(true);
        nothingWhereDenyWas(was);
    });

    it('keeps the order when Keep is ticked, and waits again before what it changes counts', async () => {
        await show(LASTING, 900, 100);
        await wait();
        await wait();
        const before = places();
        await fireEvent.press(screen.getByTestId('perm-everywhere'));
        expect(places()).toEqual(before);
        expect(await press('perm-always')).toBe(false);
        await wait();
        expect(await press('perm-always')).toBe(true);
    });

    const kept = () => !!screen.queryByRole('checkbox', { checked: true });

    it('takes no tap on Keep before Deny would, and answers an early one as Deny does', async () => {
        const said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
        await show(LASTING, 900, 100);
        await wait();
        await window(320);
        await at('perm-modal-scroll', 260);
        said.mockClear();
        await fireEvent.press(screen.getByTestId('perm-everywhere'));
        expect(kept()).toBe(false);
        expect(said).toHaveBeenCalled();
        const early = said.mock.calls.at(-1)![0];
        said.mockClear();
        await fireEvent.press(screen.getByTestId('perm-deny'));
        expect(said.mock.calls.at(-1)![0]).toBe(early);
        await wait();
        await fireEvent.press(screen.getByTestId('perm-everywhere'));
        expect(kept()).toBe(true);
    });

    it('holds the allows a second after new content under the same id, and Deny as after a move', async () => {
        await show(LASTING, 900, 100);
        await wait();
        await wait();
        await screen.rerender(tree({ ...LASTING, toolArgs: { command: 'git status --long' } }, 900));
        await measureRequest(100);
        await answersLaidOut();
        await wait(APPROVAL_ARM_MS + 50);
        expect(await press('perm-always')).toBe(false);
        expect(await press('perm-allow')).toBe(false);
        expect(await press('perm-deny')).toBe(true);
        await wait(CONTENT_ARM_MS - APPROVAL_ARM_MS);
        expect(await press('perm-allow')).toBe(true);
    });

    const failure = 'The PC did not take it.';
    const moved = () => (ScrollView.prototype as unknown as { scrollTo: jest.Mock }).scrollTo;
    const fail = async (p: GaiaNotification, height = 620) => {
        await screen.rerender(tree(p, height, { error: failure }));
        await fireEvent(screen.getByText(failure).parent!, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 200 } } });
    };
    const settled = () => wait(1000);

    it('brings a failed answer into view once, instantly under Reduce Motion, holds every answer again, and again for the next failure', async () => {
        const said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
        await show(LASTING, 620, 100);
        await settled();
        await settled();
        moved().mockClear();
        said.mockClear();
        await fail(LASTING);
        await content(1400);
        await at('perm-modal-scroll', 560);
        await wait(motion.duration.standard + 150);
        // The test phone has Reduce Motion on.
        expect(moved().mock.calls).toEqual([[{ y: 840, animated: false }]]);
        expect(await press('perm-deny')).toBe(false);
        await settled();
        expect(moved()).toHaveBeenCalledTimes(1);
        // Android reads the notice's own live region.
        expect(said.mock.calls.filter(([line]) => String(line).includes(failure))).toHaveLength(Platform.OS === 'ios' ? 1 : 0);
        await screen.rerender(tree(LASTING, 620, { error: null }));
        await fail(LASTING);
        await settled();
        expect(moved()).toHaveBeenCalledTimes(2);
    });

    it('never moves the page under a finger, only once it lifts, and not at all once dragged', async () => {
        await show(LASTING, 620, 100);
        await settled();
        moved().mockClear();
        const page = () => screen.getByTestId('perm-modal-scroll');
        await fireEvent(page(), 'touchStart');
        await fail(LASTING);
        await content(1400);
        await at('perm-modal-scroll', 560);
        await settled();
        expect(moved()).not.toHaveBeenCalled();
        await fireEvent(page(), 'touchEnd');
        await settled();
        expect(moved()).toHaveBeenCalledTimes(1);
        await screen.rerender(tree(LASTING, 620, { error: null }));
        await fireEvent(page(), 'scrollBeginDrag');
        await fail(LASTING);
        await settled();
        expect(moved()).toHaveBeenCalledTimes(1);
    });

    it('puts the first line at the top of a failure taller than the page', async () => {
        await show(LASTING, 620, 100);
        await settled();
        moved().mockClear();
        await fail(LASTING);
        await content(1400);
        await at('perm-modal-scroll', 180);
        await settled();
        // The content ends with 16 of padding under the 200 of the failure; on a page this short the box scrolls away.
        expect(moved().mock.calls.at(-1)).toEqual([{ y: 1400 - 16 - 200, animated: false }]);
    });

    const scrollPageTo = (y: number, tall = 400) => fireEvent.scroll(screen.getByTestId('perm-modal-scroll'), { nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 300, height: tall }, layoutMeasurement: { width: 300, height: 300 } } });
    const spoken = () => allowableRef.current?.() ?? null;
    /** A page that scrolls 100 points to show a failure, which brings the whole box into view. */
    const scrolledItself = async (p: GaiaNotification, more: object = {}) => {
        await screen.rerender(tree(p, 620, { allowableRef, error: failure, ...more }));
        await fireEvent(screen.getByText(failure).parent!, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 60 } } });
        await content(400);
        await wait(motion.duration.standard + 150);
        await scrollPageTo(100);
        await settled();
    };

    it("counts nothing the page's own scroll brought into view as seen, until the person scrolls, by wheel or key too", async () => {
        await show(LASTING, 620, 150, { allowableRef }, true);
        await at('perm-page-heading', 200);
        await at('perm-modal-scroll', 300);
        await content(400);
        await settled();
        expect(spoken()).toBeNull();
        await scrolledItself(LASTING);
        expect(moved().mock.calls.at(-1)).toEqual([{ y: 100, animated: false }]);
        expect(spoken()).toBeNull();
        // A late event from that scroll.
        await scrollPageTo(100);
        await settled();
        expect(spoken()).toBeNull();
        // The page gets shorter, which pulls the scroll back to its new end.
        await scrollPageTo(80, 380);
        await settled();
        expect(spoken()).toBeNull();
        await scrollPageTo(90);
        await wait(APPROVAL_ARM_MS - 100);
        expect(spoken()).toBeNull();
        await settled();
        expect(spoken()).not.toBeNull();
    });

    it('holds a card with no box after the page moved itself, until the person has scrolled or it all fits', async () => {
        const bare = prompt('run_shell_command', {}, { alwaysScope: 'run_shell_command:cmd:ledger' });
        const open = async () => {
            await act(async () => Dimensions.set({ window: { width: 390, height: 620, fontScale: 2, scale: 2 } }));
            await render(tree(bare, 620));
            await at('perm-head', 48);
            await at('perm-answers', 400);
            await wait(FULL_SCREEN_SETTLE_MS);
            await window(620);
            await at('perm-modal-scroll', 300);
            await at('perm-page-heading', 40);
            await settled();
        };
        await open();
        await settled();
        expect(screen.queryByTestId('perm-preview-scroll')).toBeNull();
        expect(await press('perm-allow')).toBe(true);
        await scrolledItself(bare);
        await settled();
        expect(await press('perm-allow')).toBe(false);
        expect(await press('perm-always')).toBe(false);
        expect(await press('perm-deny')).toBe(true);
        await scrollPageTo(0);
        await settled();
        expect(await press('perm-allow')).toBe(true);
        // Again, and this time the page grows tall enough to show it all.
        await screen.rerender(tree(bare, 620, { error: null }));
        await scrolledItself(bare);
        await settled();
        expect(await press('perm-allow')).toBe(false);
        await at('perm-modal-scroll', 500);
        await settled();
        expect(await press('perm-allow')).toBe(true);
    });

    it('takes the one-screen layout without a deadline too', async () => {
        await show({ ...LASTING, timeoutSeconds: undefined }, 900, 100, undefined, false);
        expect(inBar()).toBe(false);
        expect(onPage()).toEqual(ONE.filter((id) => id !== 'perm-timer-note'));
    });

    it('stays as it is once the page has scrolled without a finger, until it is back at its top', async () => {
        await show(LASTING, 320, 100);
        const scrolled = (y: number) => fireEvent.scroll(screen.getByTestId('perm-modal-scroll'), { nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 300, height: 900 }, layoutMeasurement: { width: 300, height: 260 } } });
        await scrolled(50);
        await window(900);
        await at('perm-modal-scroll', 840);
        await at('perm-modal-pinned', 100);
        expect(inBar()).toBe(true);
        await scrolled(0);
        expect(inBar()).toBe(false);
    });

    it('keeps Deny in the bar while a screen reader is on', async () => {
        const reader = jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true);
        await show(LASTING, 900, 100);
        expect(inBar()).toBe(true);
        // All of it fits, so the sentence is with the time, under Deny.
        expect(onPage()).toEqual(ALLOWING);
        expect(screen.getByTestId('perm-timer')).toHaveTextContent(/Denied automatically/);
        // Restoring leaves a preset mock's answer in place.
        reader.mockResolvedValue(false);
    });

    it('gives a keyboard its focus back on Deny where it goes', async () => {
        const sent = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
        await show(LASTING, 900, 100);
        sent.mockClear();
        // Focus elsewhere: a switch moves no focus by itself.
        await window(320);
        await at('perm-modal-scroll', 260);
        expect(sent).not.toHaveBeenCalled();
        await window(900);
        await at('perm-modal-scroll', 840);
        await at('perm-modal-pinned', 100);
        expect(inBar()).toBe(false);
        await fireEvent(screen.getByTestId('perm-page-answer-deny').parent!, 'focus');
        sent.mockClear();
        await window(320);
        await at('perm-modal-scroll', 260);
        expect(inBar()).toBe(true);
        expect(sent).toHaveBeenCalledWith(expect.anything(), 'focus');
        // A browser has no such call, so only the node's own focus is used there.
        sent.mockClear();
        jest.replaceProperty(Platform, 'OS', 'web');
        await window(900);
        await at('perm-modal-scroll', 840);
        await at('perm-modal-pinned', 100);
        expect(sent).not.toHaveBeenCalled();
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
