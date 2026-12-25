// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act } from 'react';
import { Platform } from 'react-native';
import { createRoot } from 'test-renderer';

import PermissionGalleryRoute from '@/app/dev/permission';
import { translator } from '@/i18n/useT';
import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface ButtonSeen {
    onPress: () => void;
}
const mockButtons: Record<string, ButtonSeen> = {};
let mockOnly = 'shell';

jest.mock('expo-router', () => ({
    Redirect: () => null,
    useIsFocused: () => true,
    useLocalSearchParams: () => ({ only: mockOnly }),
}));
jest.mock('react-native-reanimated', () => ({
    __esModule: true,
    default: { View: jest.requireActual('react-native').View },
    FadeIn: 'FadeIn',
    FadeInDown: 'FadeInDown',
    FadeOut: 'FadeOut',
    FadeOutDown: 'FadeOutDown',
    useReducedMotion: () => true,
    useAnimatedStyle: () => ({}),
    useSharedValue: (value: unknown) => jest.requireActual<typeof import('react')>('react').useRef({ value, set(next: unknown) { this.value = next; } }).current,
    withSequence: (value: unknown) => value,
    withTiming: (value: unknown) => value,
}));
jest.mock('@/ui', () => {
    const { Text: RNText, View: RNView } = jest.requireActual('react-native');
    const Pass = ({ children }: { children?: unknown }) => children ?? null;
    const known: Record<string, unknown> = {
        Button: (p: { label: string } & ButtonSeen) => {
            mockButtons[p.label] = p;
            return null;
        },
        Disclosure: Pass,
        FirstLine: Pass,
        HScroll: Pass,
        Icon: () => null,
        Notice: ({ message, testID }: { message: string; testID?: string }) => <RNText testID={testID}>{message}</RNText>,
        Presence: ({ show, children }: { show: boolean; children?: unknown }) => (show ? children ?? null : null),
        Pressable: Pass,
        Row: Pass,
        Screen: Pass,
        ScrollBox: ({ children, testID }: { children?: unknown; testID?: string }) => <RNView testID={testID}>{children}</RNView>,
        Stack: Pass,
        Surface: Pass,
        Swap: Pass,
        Text: RNText,
        UIProvider: Pass,
        VScrollFade: Pass,
        useHeaderTag: () => null,
        useTheme: () => ({ space: { xl: 24, lg: 16, md: 12, sm: 8, xs: 4 }, colors: {}, radius: { md: 8 }, type: { caption: 13 } }),
    };
    return new Proxy({ __esModule: true, ...known }, { get: (target, key) => (key in target ? (target as Record<string | symbol, unknown>)[key] : Pass) });
});
jest.mock('@/ui/icons', () => ({ ShieldQuestion: () => null }));
jest.mock('@/ui/motion/EnterView', () => {
    const { View } = jest.requireActual('react-native');
    return { EnterView: (p: object) => <View {...p} /> };
});
jest.mock('@/features/settings/panes/UndoScene', () => ({ UndoScene: () => null }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

// Each scene and the labels its card must show, in English.
const SCENES = [
    { id: 'shell', primary: t('prompt.allowOnce') },
    { id: 'mail-bcc', primary: t('prompt.allowOnce') },
    { id: 'mail-no-cc', primary: t('prompt.allowOnce') },
    { id: 'connector', primary: t('prompt.allowOnce') },
    { id: 'connector-long', primary: t('prompt.allowOnce') },
    { id: 'tool-unlisted', primary: t('prompt.allowOnce') },
    { id: 'files-one', primary: 'Save file' },
    { id: 'files-many', primary: 'Save 8 files' },
    { id: 'files-replace', primary: 'Replace file' },
    { id: 'files-add', primary: 'Add to file' },
    { id: 'files-outside', primary: 'Save file' },
    { id: 'chat-only-new', primary: 'Save file', extra: /^Allow new files in .* for this chat$/ },
    { id: 'chat-only-existing', primary: t('prompt.allowForChat'), extra: /^Allow reading files in .* for this chat$/ },
    { id: 'changes', primary: 'Save file', extra: /^Always allow changing files in / },
];

async function mount(only: string) {
    mockOnly = only;
    for (const k of Object.keys(mockButtons)) delete mockButtons[k];
    const r = createRoot({ textComponentTypes: ['Text', 'RCTText'] });
    await act(async () => {
        r.render(<PermissionGalleryRoute />);
    });
    const layOut = () =>
        act(() => {
            r.container.queryAll((n) => n.props.testID === 'perm-starts-on-layout').forEach((n) => n.props.onLayout?.({ nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 200 } } }));
        });
    return { shown: () => JSON.stringify(r.container.toJSON()), layOut };
}
const press = (label: string) => act(() => mockButtons[label].onPress());
const wait = (ms: number) =>
    act(() => {
        jest.advanceTimersByTime(ms);
    });

describeNative('/dev/permission scenes', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it.each(SCENES)('$id shows its primary button', async ({ id, primary, extra }) => {
        await mount(id);
        expect(Object.keys(mockButtons)).toContain(primary);
        if (extra !== undefined) expect(Object.keys(mockButtons).some((label) => extra.test(label))).toBe(true);
    });

    it('Show it again holds the card again, then arms; Reset clears the last answer', async () => {
        const { shown } = await mount('shell');
        await wait(APPROVAL_ARM_MS);
        press('Allow once');
        expect(shown()).toContain('Last answer: shell: once');

        press('Reset last answer');
        expect(shown()).toContain('Last answer: none');

        press('Show it again');
        press('Allow once');
        expect(shown()).toContain('Last answer: none');
        await wait(APPROVAL_ARM_MS);
        press('Allow once');
        expect(shown()).toContain('Last answer: shell: once');
    });

    it('the 10-second card starts its clock at first layout, and again after Show it again', async () => {
        const { shown, layOut } = await mount('ten');
        const timedOut = t('prompt.expired');
        await wait(20_000);
        expect(shown()).not.toContain(timedOut);
        layOut();
        await wait(8000);
        expect(shown()).not.toContain(timedOut);
        press('Show it again');
        await wait(20_000);
        expect(shown()).not.toContain(timedOut);
        layOut();
        await wait(8000);
        expect(shown()).not.toContain(timedOut);
        await wait(3000);
        expect(shown()).toContain(timedOut);
    });
});
