// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, Text, View } from 'react-native';
import * as Reanimated from 'react-native-reanimated';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { LIST_LOAD_TIMEOUT_MS } from '@/api/constants';
import { GaiaNetworkError } from '@/api/errors';
import { GaiaClientProvider } from '@/data';
import { ConfirmSheet } from '@/features/setup/sheets/ConfirmSheet';
import { SETTINGS_SECTIONS } from '@/features/settings/sections';
import { PAGE_SCENES } from '@/features/unreachable/pageScene';
import { usePcReachStore } from '@/state/pcReach';
import { walk } from '@/test-support/a11y';
import { exitFor } from '@/ui/motion/spec';
import { AWAY_OPACITY, Button, LOCK_REASON_MS, LockBox, SearchField, tapAway, ThemeProvider } from '@/ui';
import { motion } from '@/ui/tokens/generated';
import { SheetHost } from '@/ui/overlays/SheetHost';

jest.mock('expo-router', () => ({
    router: { push: jest.fn(), replace: jest.fn() },
    useIsFocused: () => true,
    useFocusEffect: () => undefined,
    useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => false }),
    useNavigation: () => ({ openDrawer: jest.fn(), addListener: () => () => undefined }),
    useLocalSearchParams: () => ({}),
    usePathname: () => '/',
}));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const REASON = "Needs your PC, which can't be reached right now.";

const PAGES = Object.keys(PAGE_SCENES).filter((p) => p !== 'chat');

async function open(page: string) {
    const scene = PAGE_SCENES[page]!;
    const pc = { away: false };
    const calls: string[] = [];
    const client = new Proxy(scene.client(), {
        get(target, key, receiver) {
            const value = Reflect.get(target, key, receiver);
            return typeof value === 'function' ? (...args: unknown[]) => (calls.push(String(key)), pc.away ? Promise.reject(new GaiaNetworkError('http://pc/api', new Error('refused'))) : (value as (...a: unknown[]) => unknown).apply(target, args)) : value;
        },
    });
    const section = page === 'memory-settings' ? 'memory' : page;
    const Pane = scene.screen ? null : SETTINGS_SECTIONS[section as keyof typeof SETTINGS_SECTIONS].pane;
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    await render(
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetHost>{Pane ? <Pane /> : scene.screen!()}</SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );
    await act(async () => void (await jest.advanceTimersByTimeAsync(LIST_LOAD_TIMEOUT_MS + 1000)));
    const reach = async (away: boolean) => {
        pc.away = away;
        await act(async () => {
            usePcReachStore.setState({ reach: away ? 'unreachable' : 'answered' });
            void queryClient.invalidateQueries();
            await jest.advanceTimersByTimeAsync(LIST_LOAD_TIMEOUT_MS);
        });
    };
    return { queryClient, reach, calls };
}

const disabled = (p: Record<string, unknown>) => !!(p['aria-disabled'] || (p.accessibilityState as { disabled?: boolean } | undefined)?.disabled || p.editable === false);
/** Held controls a screen reader isn't told are disabled. */
const unannounced = () =>
    walk(screen.toJSON())
        .filter((n) => n.props.accessibilityHint === REASON && !disabled(n.props))
        .map((n) => String(n.props.testID ?? n.props.accessibilityLabel ?? n.type));

/** Everything that takes a tap and doesn't say it needs the PC. */
const live = () =>
    walk(screen.toJSON())
        .filter((n) => {
            const p = n.props;
            // A text field stays editable while the PC is away; only what sends it is held.
            const takes = p.accessible && (p.onClick || p.onPress || p.onResponderRelease) && n.type !== 'TextInput';
            return takes && !disabled(p) && p.accessibilityHint !== REASON;
        })
        .map((n) => String(n.props.testID ?? n.props.accessibilityLabel ?? n.type));

describeNative('controls that need the PC', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        usePcReachStore.setState({ reach: 'answered', catchingUp: false });
    });
    afterEach(() => {
        usePcReachStore.setState({ reach: 'answered', catchingUp: false });
        jest.useRealTimers();
    });

    // What still takes a tap with the PC away: it opens something, unfolds something, or works on the phone alone.
    const STAYS: Record<string, RegExp> = {
        setup: /^setup-(chat-model|cloud-keys|server|gpu|models|context|connectors|memory|language)$/,
        mode: /^(run-mode-more-|Change: )/,
        model: /^(Compare the two|About context size|model-providers-|How this works|model-group-header-|Details|Add a model from Hugging Face|local-models-toggle|gpu-memory-toggle|More models GAIA can download)/,
        features: /^features-customize-toggle$/,
        images: /^$/,
        voice: /^$/,
        // The policy link opens on the phone, like the two settings it keeps itself.
        privacy: /^privacy-((undo|retention)-toggle|policy-link)$/,
        advanced: /^(More details|advanced-view-logs|advanced-model-server-toggle|advanced-custom-toggle)$/,
        developer: /^developer-(about|diagnostics-share)$/,
        messaging: /^Open in Discord$/,
        automations: /^$/,
        'memory-settings': /^memory-open-dashboard$/,
        skills: /^(How this works|Built into GAIA|Try it|Yours)$/,
        permissions: /^(How this works|Chats with extra access)$/,
        memory: /^(Back|memory-tab-|memory-about-(more|reveal)-)/,
        documents: /^(Open sidebar|docs-filter|doc-row-main)$/,
        'skills-library': /^(Open sidebar|How this works|Built into GAIA|Try it|Yours)$/,
        scheduled: /^(Open sidebar|schedules-automations-link|schedule-card-|Past runs: )/,
        connectors: /^(Open sidebar|connectors-group-connected|GitHub, |Slack, |connectors-mcp-guide)/,
    };
    /** How many controls say they need the PC. */
    const held = () => walk(screen.toJSON()).filter((n) => n.props.accessibilityHint === REASON).length;

    it.each(PAGES)('%s: only what works without the PC stays live, and all of it comes back', async (page) => {
        const { queryClient, reach } = await open(page);
        const before = live();
        expect(held()).toBe(0);
        await reach(true);
        expect(live().filter((id) => !STAYS[page]!.test(id))).toEqual([]);
        expect(unannounced()).toEqual([]);
        await reach(false);
        expect(held()).toBe(0);
        expect(live().length).toBeGreaterThanOrEqual(before.length);
        queryClient.clear();
    });

    it.each([
        ['switch', 'voice', 'voice-captions'],
        ['choice list', 'features', 'features-modes-option-light'],
        ['segmented control', 'permissions', 'permissions-default-mode-auto'],
        ['select', 'images', 'images-size'],
        ['button', 'setup', 'setup-run-again'],
        ['icon button', 'memory', 'memory-refresh'],
        ['small button', 'permissions', 'saved-grants-remove-all'],
        ['text link', 'permissions', 'perm-grant-revoke-a-0'],
    ])('a %s says why when tapped, sends nothing, and folds the reason when the PC returns', async (_kind, page, id) => {
        const { queryClient, reach, calls } = await open(page);
        await reach(true);
        const control = screen.getByTestId(id);
        expect(control.props.accessibilityHint).toBe(REASON);
        expect(screen.queryByText(REASON)).toBeNull();
        calls.length = 0;
        await fireEvent.press(control);
        expect(screen.getByText(REASON)).toBeTruthy();
        expect(calls).toEqual([]);
        await reach(false);
        expect(screen.queryByText(REASON)).toBeNull();
        expect(screen.getByTestId(id).props.accessibilityHint).not.toBe(REASON);
        queryClient.clear();
    });

    it('a row in a menu says why and leaves the menu open, while Copy still works', async () => {
        const { queryClient, reach } = await open('memory');
        await reach(true);
        await fireEvent.press(screen.getByTestId('memory-about-more-k2'));
        await fireEvent.press(screen.getByTestId('memory-about-forget-k2'));
        expect(screen.getByText(REASON)).toBeTruthy();
        expect(screen.getByTestId('memory-about-copy-k2').props.accessibilityHint).not.toBe(REASON);
        queryClient.clear();
    });

    it.each([['per-scope', /^GitHub, /], ['per-agent', /^Slack, /]])('the %s switch of an opened connector is held', async (_kind, name) => {
        const { queryClient, reach, calls } = await open('connectors');
        await fireEvent.press(screen.getByLabelText(name));
        await act(async () => void (await jest.advanceTimersByTimeAsync(1000)));
        expect(screen.getAllByRole('switch').length).toBeGreaterThanOrEqual(1);
        await reach(true);
        calls.length = 0;
        for (const s of screen.getAllByRole('switch')) expect(s.props.accessibilityHint).toBe(REASON);
        expect(unannounced()).toEqual([]);
        await fireEvent.press(screen.getAllByRole('switch')[0]!);
        expect(calls).toEqual([]);
        queryClient.clear();
    });

    it('typing while the PC drops and returns keeps the field and its text; the keyboard key says why and sends nothing by itself', async () => {
        const { queryClient, reach, calls } = await open('skills-library');
        const field = screen.getByTestId('skills-link-field');
        await fireEvent(field, 'focus');
        await fireEvent.changeText(field, 'https://github.com/a');
        await reach(true);
        expect(screen.getByTestId('skills-link-field')).toBe(field);
        expect(field.props.editable).not.toBe(false);
        expect(screen.queryByText(REASON)).toBeNull();
        await fireEvent.changeText(field, 'https://github.com/a/b');
        calls.length = 0;
        await fireEvent(field, 'submitEditing');
        expect(screen.getByText(REASON)).toBeTruthy();
        expect(calls).toEqual([]);
        await reach(false);
        expect(screen.getByTestId('skills-link-field')).toBe(field);
        expect(field.props.value).toBe('https://github.com/a/b');
        expect(calls).not.toContain('previewSkillLink');
        queryClient.clear();
    });

    it('a search that acts as it is typed is finished when the PC drops mid-word, and held once left', async () => {
        const box = (away: boolean) => (
            <ThemeProvider>
                <SearchField locked={{ reason: REASON, away }} value="" onChangeText={() => undefined} testID="find" />
            </ThemeProvider>
        );
        const { rerender } = await render(box(false));
        await fireEvent(screen.getByTestId('find'), 'focus');
        await rerender(box(true));
        expect(screen.getByTestId('find').props.editable).toBe(true);
        await fireEvent(screen.getByTestId('find'), 'blur');
        expect(screen.getByTestId('find').props.editable).toBe(false);
    });

    it('a busy button that is also held still answers a tap', async () => {
        const press = jest.fn();
        await render(
            <ThemeProvider>
                <Button label="Run" busy locked={{ reason: REASON, away: true }} onPress={press} testID="run" />
            </ThemeProvider>,
        );
        await fireEvent.press(screen.getByTestId('run'));
        expect(screen.getByText(REASON)).toBeTruthy();
        expect(press).not.toHaveBeenCalled();
    });

    it('a tap elsewhere folds the reason; a scroll does not', async () => {
        await render(
            <ThemeProvider>
                <View {...tapAway} testID="root">
                    <Button label="Run" locked={{ reason: REASON, away: true }} testID="run" />
                </View>
            </ThemeProvider>,
        );
        const touch = async (from: number, to: number) => {
            await fireEvent(screen.getByTestId('root'), 'touchStart', { nativeEvent: { pageX: 0, pageY: from } });
            await fireEvent(screen.getByTestId('root'), 'touchEnd', { nativeEvent: { pageX: 0, pageY: to } });
        };
        await fireEvent.press(screen.getByTestId('run'));
        await touch(0, 80);
        expect(screen.getByText(REASON)).toBeTruthy();
        await touch(0, 0);
        expect(screen.queryByText(REASON)).toBeNull();
    });

    it.each([['a tap elsewhere'], ['the 5 s timer']])('a reason closed by %s leaves with the same 120 ms fade', async (by) => {
        await render(
            <ThemeProvider>
                <View {...tapAway} testID="root">
                    <Button label="Run" locked={{ reason: REASON, away: true }} testID="run" />
                </View>
            </ThemeProvider>,
        );
        await fireEvent.press(screen.getByTestId('run'));
        let node = screen.getByText(REASON).parent;
        while (node && !node.props.exiting) node = node.parent;
        const exiting = node!.props.exiting as (values: object) => { animations: object };
        expect(exiting({ currentHeight: 24 }).animations).toMatchObject({ opacity: 0 });
        expect(exitFor('height', false).duration).toBe(motion.duration.Fast);
        if (by === 'the 5 s timer') await act(async () => void (await jest.advanceTimersByTimeAsync(LOCK_REASON_MS)));
        else {
            await fireEvent(screen.getByTestId('root'), 'touchStart', { nativeEvent: { pageX: 0, pageY: 0 } });
            await fireEvent(screen.getByTestId('root'), 'touchEnd', { nativeEvent: { pageX: 0, pageY: 0 } });
        }
        expect(screen.queryByText(REASON)).toBeNull();
    });

    it.each([
        ['skills-library', 'skills-link-field', 'skills-add'],
        ['model', 'custom-model-url', 'custom-model-check'],
    ])('%s: the keyboard key says why once, under the form’s held button', async (page, field, button) => {
        const { queryClient, reach } = await open(page);
        if (page === 'model') await fireEvent.press(screen.getByText('Add a model from Hugging Face'));
        await reach(true);
        await fireEvent(screen.getByTestId(field), 'submitEditing');
        expect(screen.getAllByText(REASON)).toHaveLength(1);
        const order = walk(screen.toJSON()).map((n) => (n.props.testID === button ? 'button' : (n.children as unknown[] | null)?.includes(REASON) ? 'reason' : null)).filter(Boolean);
        expect(order).toEqual(['button', 'reason']);
        queryClient.clear();
    });

    it('an open confirm sheet holds its confirming button when the PC drops, not Cancel, and not one for the phone alone', async () => {
        const confirm = jest.fn();
        const sheet = (local?: boolean) => (
            <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                <ThemeProvider>
                    <SheetHost>
                        <ConfirmSheet open local={local} title="Remove it?" confirmLabel="Remove" cancelLabel="Keep" onConfirm={confirm} onCancel={() => undefined} />
                    </SheetHost>
                </ThemeProvider>
            </SafeAreaProvider>
        );
        const view = await render(sheet());
        await act(async () => usePcReachStore.setState({ reach: 'unreachable' }));
        expect(screen.getByTestId('confirm-ok').props.accessibilityHint).toBe(REASON);
        expect(screen.getByTestId('confirm-cancel').props.accessibilityHint).not.toBe(REASON);
        await fireEvent.press(screen.getByTestId('confirm-ok'));
        expect(confirm).not.toHaveBeenCalled();
        expect(screen.getByText(REASON)).toBeTruthy();
        await view.rerender(sheet(true));
        await fireEvent.press(screen.getByTestId('confirm-ok'));
        expect(confirm).toHaveBeenCalledTimes(1);
    });

    it('Privacy says the PC is away once, with no guess about where answers are made', async () => {
        const guess = /can.t tell right now/;
        const { queryClient, reach } = await open('privacy');
        usePcReachStore.setState({ reach: 'unreachable' });
        await reach(true);
        expect(screen.queryByText(guess)).toBeNull();
        queryClient.clear();
    });

    it('the control fades back and forth even under Reduce Motion', async () => {
        const timing = jest.spyOn(Reanimated, 'withTiming');
        const box = (away: boolean) => (
            <ThemeProvider>
                <LockBox locked={{ reason: REASON, away }}>
                    <Text>Run</Text>
                </LockBox>
            </ThemeProvider>
        );
        const { rerender } = await render(box(false));
        for (const [away, to] of [[true, AWAY_OPACITY], [false, 1]] as const) {
            timing.mockClear();
            await rerender(box(away));
            expect(timing.mock.calls.map(([value, config]) => [value, config?.reduceMotion])).toEqual([[to, Reanimated.ReduceMotion.Never]]);
        }
        timing.mockRestore();
    });
});
