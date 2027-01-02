// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** How the approval card shares its height: whole lines of what is approved first, and a count of nothing but those. */

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AccessibilityInfo, Dimensions, Platform, StyleSheet, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { GaiaNotification } from '@webui/types/agent';
import { APPROVAL_ARM_MS, SHORT_RUN_LINES } from '@webui/utils/permissionPrompts.core';

import { layOut, prompt, USUAL, withApprovalPhone } from '@/test-support/approvalPhone';
import { PRESSABLE_MIN_SIZE, Text, ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { Content, Placed } from './Measured';
import { FULL_SCREEN_SETTLE_MS, PermissionPrompt } from './PermissionPrompt';
import { LeftOut, PreviewBox } from './PreviewBox';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

jest.mock('react-native/Libraries/Modal/Modal', () => ({
    __esModule: true,
    default: ({ children }: { children?: ReactNode }) => children ?? null,
}));

const HIDDEN = { includeHiddenElements: true };
/** As tall as the app sets its code, or a point more. */
const LINE = 20;
const PHONE = { ...USUAL, line: LINE };
const lines = (n: number) => Array.from({ length: n }, (_, i) => `berth ${i + 1}`).join('\n');
const FILE = (n: number) => prompt('write_file', { file_path: '/srv/a.txt', content: lines(n) });
const wait = (ms = APPROVAL_ARM_MS + 50) => act(async () => { jest.advanceTimersByTime(ms); });
const at = (id: string, height: number, y = 0) => fireEvent(screen.getByTestId(id, HIDDEN), 'layout', { nativeEvent: { layout: { x: 0, y, width: 300, height } } });
const textHeight = () => StyleSheet.flatten(screen.getByTestId('perm-preview').props.style).maxHeight as number;
const strip = () => StyleSheet.flatten(screen.getByTestId('perm-preview-more').props.style).height as number;
const count = () => {
    const shown = screen.queryByTestId('perm-preview-count');
    return shown ? Number(/\d+/.exec(String(shown.children.join('')))?.[0]) : 0;
};

const mount = async (p: GaiaNotification, maxHeight: number, [width, height] = [390, 844]) => {
    await act(async () => Dimensions.set({ window: { width, height, fontScale: 1, scale: 2 } }));
    await render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width, height }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>
                <SheetHost>
                    <PermissionPrompt prompt={p} maxHeight={maxHeight} onAnswer={jest.fn()} />
                </SheetHost>
            </ThemeProvider>
        </SafeAreaProvider>,
    );
    await at('perm-head', 24);
    await at('perm-answers', 200);
};

describeNative('the least an approval card shows of what is approved', () => {
    withApprovalPhone();

    it.each(Array.from({ length: 14 }, (_, i) => 300 + 20 * i))('is three whole lines clear of the fade, or the card is a page: %i points of room', async (maxHeight) => {
        await mount(FILE(40), maxHeight);
        const { drawn } = await layOut(PHONE, true);
        await wait(FULL_SCREEN_SETTLE_MS + 50);
        if (screen.queryByTestId('perm-modal')) return;
        const first = drawn.find(({ text }) => text.includes('berth 1'))!;
        expect(textHeight() - 24).toBeGreaterThanOrEqual(first.top + 3 * LINE);
    });

    it('is reached on both sides of that', async () => {
        const isPage = async (maxHeight: number) => {
            await mount(FILE(40), maxHeight);
            await layOut(PHONE, true);
            await wait(FULL_SCREEN_SETTLE_MS + 50);
            const page = screen.queryByTestId('perm-modal') !== null;
            await screen.unmount();
            return page;
        };
        expect(await isPage(300)).toBe(true);
        expect(await isPage(560)).toBe(false);
    });
});

describeNative('the count of lines still below', () => {
    withApprovalPhone();

    it.each([['a file', FILE(40), 40], ['a command', prompt('run_shell_command', { command: lines(SHORT_RUN_LINES + 1) }), SHORT_RUN_LINES + 1]])('is of the lines of %s alone, whatever GAIA adds around them', async (_, p, all) => {
        await mount(p, 560);
        const { drawn } = await layOut(PHONE, true);
        await wait();
        await wait();
        const code = drawn.filter(({ text }) => /berth \d/.test(text));
        // A line is still below until all of it shows; what an excerpt leaves out is below too.
        const below = code.reduce((sum, { top, bottom }) => sum + Math.max(0, Math.ceil((bottom - Math.max(top, USUAL.view)) / LINE)), 0);
        const leftOut = all - code.reduce((sum, { top, bottom }) => sum + (bottom - top) / LINE, 0);
        expect(below).toBeGreaterThan(0);
        expect(count()).toBe(below + leftOut);
    });

    /** The command's rows, wrapped ones too, whose bottom is past `edge`: a point may be cut, as by rounding. */
    const rowsPast = (drawn: Awaited<ReturnType<typeof layOut>>['drawn'], edge: number) =>
        drawn
            .filter(({ text }) => /berth \d/.test(text))
            .reduce((sum, { top, bottom }) => {
                const rows = Math.round((bottom - top) / LINE);
                return sum + Array.from({ length: rows }, (_, k) => top + ((k + 1) * (bottom - top)) / rows).filter((end) => end > edge + 1).length;
            }, 0);
    /** Lays out a text drawn in parts until all of it is there. */
    const layOutAll = async (phone: typeof PHONE & { extra: number }) => {
        for (let drawn = 0; ; ) {
            const now = await layOut(phone, true);
            if (now.drawn.length === drawn) return now;
            drawn = now.drawn.length;
        }
    };
    const WRAPPED = (n: number) => prompt('run_shell_command', { command: Array.from({ length: n }, (_, i) => `echo berth ${i + 1}`.padEnd(PHONE.columns + 5, '.')).join('\n') });

    it.each([
        // iOS adds half a point to a text, not to each of its rows.
        ['a text', 60, { extra: 0.5 }],
        ['a text', 400, { extra: 0.5 }],
        // Android rounds each row up to its own pixels.
        ['a row', 60, { extra: 0, line: LINE + 0.19 }],
        ['a row', 400, { extra: 0, line: LINE + 0.19 }],
    ])('is right where the phone draws %s a little taller, however long the command: %i lines on two rows each', async (_, n, taller) => {
        await mount(WRAPPED(n), 560);
        const { drawn, content } = await layOutAll({ ...PHONE, ...taller });
        await wait();
        await wait();
        expect(rowsPast(drawn, 0)).toBe(2 * n);
        for (const y of [0, 97, content / 2, content - USUAL.view - 60]) {
            await fireEvent.scroll(screen.getByTestId('perm-preview-scroll'), { nativeEvent: { contentOffset: { x: 0, y } } });
            expect([y, count()]).toEqual([y, rowsPast(drawn, y + USUAL.view)]);
        }
    });

    it('has a row until all of it is in view, at every place the box is scrolled to', async () => {
        await mount(WRAPPED(60), 560);
        const { drawn } = await layOutAll({ ...PHONE, extra: 0.5 });
        await wait();
        await wait();
        for (let y = 0; y < 3 * LINE; y += 1) {
            await fireEvent.scroll(screen.getByTestId('perm-preview-scroll'), { nativeEvent: { contentOffset: { x: 0, y } } });
            expect([y, count()]).toEqual([y, rowsPast(drawn, y + USUAL.view)]);
        }
    });

    it('is right for one line on very many rows', async () => {
        await mount(prompt('run_shell_command', { command: `echo berth 1${'.'.repeat(200 * PHONE.columns - 12)}` }), 560);
        const { drawn, content } = await layOutAll({ ...PHONE, extra: 0.5 });
        await wait();
        await wait();
        // Until the whole line has been in view, the hint stands where the count does.
        const last = content - USUAL.view;
        for (let y = 0; y < last + 100; y += 100) {
            for (const event of ['scrollBeginDrag', 'scroll', 'scrollEndDrag']) await fireEvent(screen.getByTestId('perm-preview-scroll'), event, { nativeEvent: { contentOffset: { x: 0, y: Math.min(y, last) } } });
            await wait();
        }
        await fireEvent.scroll(screen.getByTestId('perm-preview-scroll'), { nativeEvent: { contentOffset: { x: 0, y: 0 } } });
        expect(rowsPast(drawn, 0)).toBe(200);
        expect(count()).toBe(rowsPast(drawn, USUAL.view));
    });

    const Box = ({ children }: { children: ReactNode }) => (
        <ThemeProvider>
            <PreviewBox maxHeight={200} line={LINE} maxScale={1.5}>
                {children}
            </PreviewBox>
        </ThemeProvider>
    );
    const scrolled = async (content: number, y = 0) => {
        await at('perm-preview-row', LINE);
        await at('perm-preview-content', content);
        await at('perm-preview-scroll', 180);
        await fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 300, content);
        if (y) await fireEvent.scroll(screen.getByTestId('perm-preview-scroll'), { nativeEvent: { contentOffset: { x: 0, y } } });
    };

    it('leaves out labels and buttons, follows a nested part to its place, and has nothing left to say with only those below', async () => {
        await render(
            <Box>
                <View>
                    <Text>What will be saved</Text>
                </View>
                <Placed testID="outer">
                    <Content testID="code">
                        <Text>code</Text>
                    </Content>
                </Placed>
                <View>
                    <Text>Show all</Text>
                </View>
            </Box>,
        );
        // 100 points of label, 20 lines, then 60 points of buttons.
        await at('outer', 460, 40);
        await at('code', 20 * LINE, 60);
        await scrolled(560);
        // 180 is 80 points, or 4 lines, into them.
        expect(count()).toBe(16);
        await fireEvent.scroll(screen.getByTestId('perm-preview-scroll'), { nativeEvent: { contentOffset: { x: 0, y: 200 } } });
        expect(count()).toBe(6);
        await fireEvent.scroll(screen.getByTestId('perm-preview-scroll'), { nativeEvent: { contentOffset: { x: 0, y: 330 } } });
        // The end of the text is in view, with a button still below.
        expect(screen.queryByTestId('perm-preview-count')).toBeNull();
        expect(strip()).toBeGreaterThan(0);
    });

    it('takes in the lines an excerpt leaves out, until its line for them is in view', async () => {
        await render(
            <Box>
                <Content testID="code">
                    <Text>code</Text>
                </Content>
                <Content testID="out" left={112}>
                    <Text>112 lines left out</Text>
                </Content>
            </Box>,
        );
        await at('code', 15 * LINE);
        await at('out', LINE, 15 * LINE);
        await scrolled(16 * LINE);
        expect(count()).toBe(6 + 112);
        await fireEvent.scroll(screen.getByTestId('perm-preview-scroll'), { nativeEvent: { contentOffset: { x: 0, y: 16 * LINE - 180 } } });
        expect(screen.queryByTestId('perm-preview-count')).toBeNull();
    });
});

describeNative('the line for what an excerpt leaves out', () => {
    withApprovalPhone();
    const SHOWS = 'perm-lines-left-out';
    /** Eight lines, the line for the 18 left out, then ten more, each `line` tall. */
    const open = async (maxHeight = 200, line = LINE) => {
        await render(
            <ThemeProvider>
                <PreviewBox maxHeight={maxHeight} line={line} maxScale={1.5}>
                    <Content testID="head">
                        <Text>head</Text>
                    </Content>
                    <View testID="between">
                        <LeftOut left={18}>
                            <Text>18 lines not shown</Text>
                        </LeftOut>
                    </View>
                    <Content testID="tail">
                        <Text>tail</Text>
                    </Content>
                </PreviewBox>
            </ThemeProvider>,
        );
        await at('perm-preview-row', line);
        await at('head', 8 * line);
        await fireEvent(screen.getByTestId(SHOWS).parent!, 'layout', { nativeEvent: { layout: { x: 0, y: 8 * line, width: 300, height: line } } });
        await at('tail', 10 * line, 9 * line);
        await at('perm-preview-content', 19 * line);
        await fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 300, 19 * line);
    };
    const scrollTo = async (y: number) => {
        await fireEvent.scroll(screen.getByTestId('perm-preview-scroll'), { nativeEvent: { contentOffset: { x: 0, y } } });
        await wait(300);
    };
    const view = (height: number) => at('perm-preview-scroll', height);
    const said = () => screen.getByTestId(SHOWS).children.length > 0;
    const down = () => screen.queryByTestId('perm-preview-down') !== null;

    it('is never cut by the bottom edge, and never beside a count', async () => {
        await open();
        const seen = new Set<string>();
        for (let height = 100; height <= 19 * LINE; height += 4) {
            await view(height);
            await wait(300);
            const whole = height >= 19 * LINE || 9 * LINE <= height - 24 + 1;
            expect(said()).toBe(whole);
            expect([count() > 0, down()].filter(Boolean).length).toBeLessThanOrEqual(1);
            if (said()) expect(count()).toBe(0);
            // Until it shows, the count has its lines.
            else expect(count()).toBeGreaterThan(18);
            seen.add(`${said()} ${count() > 0} ${down()}`);
        }
        expect([...seen]).toEqual(['false true false', 'true false true', 'true false false']);
    });

    it('scrolls away at the top edge like any other line, and the count goes on once it is past', async () => {
        await open();
        await view(120);
        await scrollTo(8 * LINE + 6);
        expect(said()).toBe(true);
        expect(count()).toBe(0);
        expect(down()).toBe(true);
        await scrollTo(9 * LINE + 2);
        expect(down()).toBe(false);
        expect(count()).toBeGreaterThan(0);
        expect(count()).toBeLessThan(18);
    });

    it.each([1, 1.2])('is said at every place the smallest box is scrolled to, by the count or by itself, at %f times the text size', async (scale) => {
        const line = 17 * scale;
        await open(86, line);
        await at('perm-preview-down-size', line);
        const shows = 84 - strip();
        await view(shows);
        // Less than the line is clear of both fades.
        expect(shows - 2 * 24).toBeLessThan(line);
        const seen = new Set<string>();
        for (let y = 0; y <= 19 * line - shows; y += 2) {
            await scrollTo(y);
            // The ten lines after it are all the count could have without the 18.
            const counts = count() > 10;
            const state = counts ? 'counted' : said() && 9 * line > y ? 'shown' : 9 * line <= y ? 'past' : 'unsaid';
            expect([y, state]).not.toEqual([y, 'unsaid']);
            expect([count() > 0, down()].filter(Boolean).length).toBeLessThanOrEqual(1);
            seen.add(state);
        }
        expect([...seen]).toEqual(['counted', 'shown', 'past']);
    });

    it('keeps its place while it is out of view', async () => {
        await open();
        await view(100);
        expect(screen.getAllByText('18 lines not shown', HIDDEN)).toHaveLength(1);
        await view(300);
        expect(screen.getAllByText('18 lines not shown', HIDDEN)).toHaveLength(2);
    });

    it('is there for a screen reader wherever the box is scrolled', async () => {
        const reader = jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true);
        await open();
        await view(100);
        expect(screen.getByText('18 lines not shown')).toBeTruthy();
        reader.mockResolvedValue(false);
    });
});

describeNative('Keep for every chat', () => {
    withApprovalPhone();

    it('fills the room between Always allow and Deny with its own target, as tall as a finger needs', async () => {
        const p = prompt('write_file', { file_path: '/srv/a.txt', content: 'hi' }, { alwaysScope: 'write_file:/srv/a.txt' });
        await render(
            <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                <ThemeProvider>
                    <SheetHost>
                        <PermissionPrompt prompt={p} maxHeight={560} onAnswer={jest.fn()} onEverywhere={jest.fn()} />
                    </SheetHost>
                </ThemeProvider>
            </SafeAreaProvider>,
        );
        const target = screen.getByTestId('perm-everywhere');
        const inner = StyleSheet.flatten((target.children[0] as typeof target).props.style);
        expect(inner).toMatchObject({ minHeight: PRESSABLE_MIN_SIZE, justifyContent: 'center' });
        const margins: unknown[] = [];
        for (let up = target.parent; up && up.props.testID !== 'perm-answer-buttons'; up = up.parent) margins.push(StyleSheet.flatten(up.props.style)?.marginVertical);
        // The gap on each side is 8, and all of it is the target's.
        expect(margins.filter((m) => m !== undefined)).toEqual([-8]);
    });
});

describeNative('a card with no deadline', () => {
    withApprovalPhone();

    it('settles on whether its box has a count, however near the text is to filling it', async () => {
        await mount({ ...FILE(20), timeoutSeconds: undefined }, 560);
        const LINE_FOR_HINTS = 24;
        const slot = () => screen.queryByTestId('perm-arming-slot', HIDDEN) !== null;
        const ends = new Set<boolean>();
        for (let content = 160; content <= 480; content += 8) {
            await fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 300, content);
            const states: boolean[] = [];
            for (let i = 0; i < 6; i++) {
                await at('perm-answers', 200 + (slot() ? LINE_FOR_HINTS : 0));
                states.push(screen.queryByTestId('perm-preview-more') !== null);
            }
            expect([content, states.slice(2)]).toEqual([content, Array(4).fill(states[2])]);
            ends.add(states[2]!);
        }
        expect([...ends]).toEqual([false, true]);
    });
});

describeNative('the full-screen page', () => {
    withApprovalPhone();
    const open = async (region: number, p = FILE(120), screenSize?: [number, number]) => {
        await mount(p, 300, screenSize);
        await fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 300, 2200);
        await wait(FULL_SCREEN_SETTLE_MS + 50);
        await at('perm-modal-scroll', region);
        await at('perm-page-heading', 40);
        await fireEvent(screen.getByTestId('perm-page-heading').parent!.parent!, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 40 } } });
        await at('perm-page-notes', 60);
        await at('perm-page-answer-once', 50);
        await at('perm-page-answer-deny', 50);
        await fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 300, 2200);
    };

    it('gives its box all the height the rest leaves, whatever the screen', async () => {
        const sizes: number[] = [];
        for (const region of [600, 700, 900]) {
            await open(region);
            sizes.push(textHeight() + strip());
            // Nothing scrolls but the box, so the bar has no line for hints.
            expect(screen.queryByTestId('perm-arming-slot', HIDDEN)).toBeNull();
            await screen.unmount();
        }
        expect(sizes[1]! - sizes[0]!).toBe(100);
        expect(sizes[2]! - sizes[1]!).toBe(200);
    });

    it.each(Array.from({ length: 40 }, (_, i) => 240 + 6 * i))('settles on whether it scrolls with a long command on the smallest phone, though the line for hints takes its room from the page: %i points', async (full) => {
        await open(full, prompt('run_shell_command', { command: lines(60) }), [320, 568]);
        const LINE_FOR_HINTS = 24;
        const slot = () => screen.queryByTestId('perm-arming-slot', HIDDEN);
        const states: boolean[] = [];
        for (let i = 0; i < 8; i++) {
            // The phone tells the line's own height first, then the page's.
            if (slot()) await at('perm-arming-slot', LINE_FOR_HINTS - 4);
            await at('perm-modal-scroll', full - (slot() ? LINE_FOR_HINTS : 0));
            states.push(slot() !== null);
        }
        expect(states.slice(2).every((on) => on === states[2])).toBe(true);
        expect(screen.getByTestId('perm-allow', HIDDEN)).toBeTruthy();
    });

    it('settles on whether its box has a count with no deadline, however near the text is to filling it', async () => {
        const full = 700;
        await open(full, { ...FILE(120), timeoutSeconds: undefined });
        const LINE_FOR_HINTS = 24;
        const slots = () => ['perm-arming-slot', 'perm-time-slot'].filter((id) => screen.queryByTestId(id, HIDDEN)).length;
        const ends = new Set<boolean>();
        for (let content = 200; content <= 760; content += 8) {
            await fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 300, content);
            const states: boolean[] = [];
            for (let i = 0; i < 6; i++) {
                await at('perm-modal-scroll', full - slots() * LINE_FOR_HINTS);
                states.push(screen.queryByTestId('perm-preview-more') !== null);
            }
            expect([content, states.slice(2)]).toEqual([content, Array(4).fill(states[2])]);
            ends.add(states[2]!);
        }
        expect([...ends]).toEqual([false, true]);
    });

    it('scrolls as a whole, with a line for hints beside Deny, where the box would get under three lines', async () => {
        await open(200);
        expect(screen.getByTestId('perm-arming-slot', HIDDEN)).toBeTruthy();
        expect(textHeight()).toBeGreaterThanOrEqual(3 * LINE);
    });
});

describeNative('the countdown', () => {
    withApprovalPhone();
    const sizes = async (long: number, short: number) => {
        const [a, b] = screen.getByTestId('perm-timer-sizes', HIDDEN).children as ReturnType<typeof screen.getByTestId>[];
        for (const [node, height] of [[a!, long], [b!, short]] as const) await fireEvent(node, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height } } });
    };
    const text = () => [screen.getByTestId('perm-timer').children].flat(5).join('');

    it('starts ten minutes at 9:59 and counts on from there, on one line', async () => {
        await mount(FILE(2), 560);
        expect(screen.queryByTestId('perm-timer-sizes', HIDDEN)).toBeNull();
        expect(text()).toContain('9:59');
        await wait(1000);
        expect(text()).toContain('9:59');
        await wait(1000);
        expect(text()).toContain('9:58');
        expect(text()).not.toContain('\n');
    });

    const LONGER = { ...FILE(2), timeoutSeconds: 601 };

    it('has its sentence on a line of its own where a longer time would change the line on its way to 9:59', async () => {
        await mount(LONGER, 560);
        // Each as tall as it is, not stretched to the other.
        expect(StyleSheet.flatten(screen.getByTestId('perm-timer-sizes', HIDDEN).props.style).alignItems).toBe('flex-start');
        await sizes(2 * LINE, LINE);
        expect(text()).toContain('\n');
        await wait(3000);
        expect(text()).toContain('9:58');
        expect(text()).toContain('\n');
    });

    it('stays on one line where both fit', async () => {
        await mount(LONGER, 560);
        await sizes(LINE, LINE);
        expect(text()).not.toContain('\n');
    });
});
