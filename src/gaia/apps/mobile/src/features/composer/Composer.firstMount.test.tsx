// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { createRoot } from 'test-renderer';

import { Composer } from './Composer';

// Acts as Android does when an entering animation never finishes: the view stays at opacity 0.
jest.mock('react-native-reanimated', () => {
    const React = jest.requireActual('react');
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- the preset's react-native, as jest.setup.js uses
    const { View } = require('react-native');
    const Skip = React.createContext(false);
    const AnimatedView = ({ entering, style, ...props }: { entering?: unknown; style?: unknown }) => {
        const skip = React.useContext(Skip);
        return React.createElement(View, { ...props, style: entering && !skip ? [style, { opacity: 0 }] : style });
    };
    const fade = { duration: () => fade, reduceMotion: () => fade };
    return {
        __esModule: true,
        default: { View: AnimatedView, createAnimatedComponent: (c: unknown) => c },
        LayoutAnimationConfig: ({ skipEntering, children }: { skipEntering?: boolean; children: ReactNode }) => React.createElement(Skip.Provider, { value: !!skipEntering }, children),
        FadeIn: fade,
        FadeOut: fade,
        Easing: { bezier: () => undefined },
        LinearTransition: { duration() { return this; }, easing() { return this; } },
        useAnimatedStyle: () => ({}),
        useReducedMotion: () => false,
        useSharedValue: (value: unknown) => ({ value }),
        withTiming: (value: unknown) => value,
        withRepeat: (value: unknown) => value,
        withSequence: (value: unknown) => value,
        cancelAnimation: () => undefined,
    };
});
jest.mock('./AttachButton', () => ({ AttachButton: 'AttachButton' }));
jest.mock('./AttachmentChips', () => ({ AttachmentChips: 'AttachmentChips' }));
jest.mock('@/i18n/useT', () => ({ useLocaleCode: () => 'en', useT: () => Object.assign((key: string) => key, { bare: (key: string) => key, plural: (key: string) => key }) }));
jest.mock('@/ui/icons', () => ({ ArrowUp: 'ArrowUp', AudioLines: 'AudioLines', Square: 'Square' }));
jest.mock('@/ui', () => {
    const { createElement: mockElement } = jest.requireActual('react');
    const host = (type: string) => (props: Record<string, unknown>) => mockElement(type, props, props.children as ReactNode);
    return {
        Button: host('Button'),
        IconButton: host('IconButton'),
        Notice: host('Notice'),
        TextField: host('TextField'),
        Row: host('Row'),
        Stack: host('Stack'),
        Surface: host('Surface'), ScrollFade: host('ScrollFade'), useTheme: () => ({ colors: {} }),
    };
});

type Instance = ReturnType<ReturnType<typeof createRoot>['container']['queryAll']>[number];

function hiddenByAncestor(node: Instance | null): boolean {
    for (let n = node; n; n = n.parent) {
        if (StyleSheet.flatten(n.props.style as never)?.opacity === 0) return true;
    }
    return false;
}

describe('Composer on first mount', () => {
    it('shows an editable message field in an open chat, never left transparent by a fade', async () => {
        const r = createRoot();
        await act(async () => r.render(<Composer value="" onChange={() => undefined} onSend={jest.fn()} onVoice={jest.fn()} />));
        const field = r.container.queryAll((i) => i.props.testID === 'composer-input')[0];
        expect(field).toBeDefined();
        expect(field.props.disabled).toBe(false);
        expect(hiddenByAncestor(field)).toBe(false);
        expect(r.container.queryAll((i) => i.props.testID === 'composer-voice').length).toBeGreaterThan(0);
    });
});
