// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, type ReactNode } from 'react';
import { createRoot } from 'test-renderer';

import { fakeHardwareKeyboard } from '@/test-support/fakeHardwareKeyboard';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { Composer } from './Composer';

const mockFocus = jest.fn();
const roots: ReturnType<typeof createRoot>[] = [];
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('./AttachButton', () => ({ AttachButton: 'AttachButton' }));
jest.mock('./AttachmentChips', () => ({ AttachmentChips: 'AttachmentChips' }));
jest.mock('@/i18n/useT', () => ({ useLocaleCode: () => 'en', useT: () => Object.assign((key: string) => key, { bare: (key: string) => key, plural: (key: string) => key }) }));
jest.mock('@/ui/icons', () => ({ ArrowUp: 'ArrowUp', AudioLines: 'AudioLines', Square: 'Square' }));
jest.mock('@/ui', () => {
    const { createElement: mockElement, useEffect: mockUseEffect } = jest.requireActual('react');
    const host = (type: string) => (props: Record<string, unknown>) => mockElement(type, props, props.children as ReactNode);
    // The box hands its input to inputRef as the real TextField does.
    function TextField(props: { inputRef?: (node: { focus: () => void } | null) => void } & Record<string, unknown>) {
        const { inputRef } = props;
        mockUseEffect(() => {
            inputRef?.({ focus: mockFocus });
            return () => inputRef?.(null);
        }, [inputRef]);
        return mockElement('TextField', props);
    }
    return { Button: host('Button'), IconButton: host('IconButton'), ActionButton: host('ActionButton'), Notice: host('Notice'), TextField, Row: host('Row'), Stack: host('Stack'), Surface: host('Surface'), ScrollFade: host('ScrollFade'), useTheme: () => ({ colors: {}, radius: {} }) };
});

type Root = ReturnType<typeof createRoot>;
const find = (r: Root, testID: string) => r.container.queryAll((i) => i.props.testID === testID)[0];

async function mount(running = false) {
    const r = createRoot();
    roots.push(r);
    await act(async () => r.render(<Composer onSend={jest.fn()} running={running} />));
    return r;
}

async function send(r: Root) {
    await act(async () => find(r, 'composer-input').props.onChangeText('hello'));
    await act(async () => find(r, 'composer-send').props.onPress());
}

async function openAndCloseSheet() {
    await act(async () => sheetStore.present({ id: 'sheet', open: true, onClose: () => undefined, dismissible: true }));
    await act(async () => sheetStore.release('sheet'));
    expect(mockFocus).not.toHaveBeenCalled();
    await act(async () => sheetStore.finished('sheet'));
}

describe('CMP-28 the box keeps focus after a reply', () => {
    let keyboard: ReturnType<typeof fakeHardwareKeyboard>;
    afterEach(() => {
        act(() => roots.splice(0).forEach((r) => r.unmount()));
        act(() => keyboard.restore());
        act(() => sheetStore.reset());
        mockFocus.mockClear();
    });

    describe('with a hardware keyboard attached', () => {
        beforeEach(() => {
            keyboard = fakeHardwareKeyboard({ inUse: true });
        });

        it('CMP-28: focuses the box when it shows', async () => {
            await mount();
            expect(mockFocus).toHaveBeenCalled();
        });

        it('CMP-28: focuses the box again after a send', async () => {
            const r = await mount();
            mockFocus.mockClear();
            await send(r);
            expect(mockFocus).toHaveBeenCalledTimes(1);
        });

        it('CMP-28: focuses the box once a reply ends', async () => {
            const r = await mount(true);
            mockFocus.mockClear();
            await act(async () => r.render(<Composer onSend={jest.fn()} running={false} />));
            expect(mockFocus).toHaveBeenCalledTimes(1);
        });

        it('CMP-28: the refocus only focuses: the box draws no ring and keeps every other prop', async () => {
            const r = await mount();
            const look = () => {
                const { value: _value, ...rest } = find(r, 'composer-input').props as Record<string, unknown>;
                return Object.fromEntries(Object.entries(rest).filter(([, v]) => typeof v !== 'function'));
            };
            await act(async () => find(r, 'composer-input').props.onChangeText('hello'));
            const before = look();
            mockFocus.mockClear();
            await act(async () => find(r, 'composer-send').props.onPress());
            expect(mockFocus).toHaveBeenCalledTimes(1);
            expect(look()).toEqual(before);
            expect(r.container.queryAll((i) => i.props.testID === 'list-row-focus-ring' || 'keyboardFocus' in i.props)).toHaveLength(0);
        });

        it('CMP-28: focuses the box once a sheet has closed, not while it shows', async () => {
            await mount();
            mockFocus.mockClear();
            await openAndCloseSheet();
            expect(mockFocus).toHaveBeenCalledTimes(1);
        });
    });

    describe('with a keyboard connected but no key pressed (the simulator always has the Mac\'s)', () => {
        beforeEach(() => {
            keyboard = fakeHardwareKeyboard();
            act(() => keyboard.attach());
        });

        it('CMP-28: never focuses the box: not when it shows, after a send, when a reply ends or when a sheet closes', async () => {
            const r = await mount(true);
            await act(async () => r.render(<Composer onSend={jest.fn()} running={false} />));
            await send(r);
            await openAndCloseSheet();
            expect(mockFocus).not.toHaveBeenCalled();
        });

        it('CMP-28: focuses the box after a send once a key has been pressed', async () => {
            const r = await mount();
            act(() => keyboard.type());
            await send(r);
            expect(mockFocus).toHaveBeenCalledTimes(1);
        });
    });

    describe('once the on-screen keyboard has shown', () => {
        beforeEach(() => {
            keyboard = fakeHardwareKeyboard({ inUse: true });
        });

        it('CMP-28: stops focusing the box: not after a send, when a reply ends or when a sheet closes', async () => {
            const r = await mount(true);
            act(() => keyboard.showSoftKeyboard());
            mockFocus.mockClear();
            await act(async () => r.render(<Composer onSend={jest.fn()} running={false} />));
            await send(r);
            await openAndCloseSheet();
            expect(mockFocus).not.toHaveBeenCalled();
        });
    });

    describe('with only the on-screen keyboard', () => {
        beforeEach(() => {
            keyboard = fakeHardwareKeyboard();
        });

        it('CMP-28: never focuses the box: not when it shows, after a send, when a reply ends or when a sheet closes', async () => {
            const r = await mount(true);
            await act(async () => r.render(<Composer onSend={jest.fn()} running={false} />));
            await send(r);
            await openAndCloseSheet();
            expect(mockFocus).not.toHaveBeenCalled();
        });

        it('CMP-28: never asks to capture keys', async () => {
            const r = await mount();
            await send(r);
            expect(keyboard.capturing).toBe(false);
        });
    });
});
