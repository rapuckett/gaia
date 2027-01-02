// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Dimensions, StyleSheet, type ViewStyle } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { GaiaNotification } from '@webui/types/agent';
import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

import { FULL_SCREEN_SETTLE_MS, PermissionPrompt } from '@/features/chat/permission/PermissionPrompt';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

type Node = ReturnType<typeof screen.getByTestId>;
type Allowable = { current: (() => string | null) | null };

/** A phone: its window and text size, the characters and height of a line of code, and the height of the box. */
interface Phone {
    width: number;
    height: number;
    fontScale: number;
    columns: number;
    line: number;
    view: number;
    page: boolean;
    /** How far each drag goes: a line, unless given. */
    step?: number;
    /** What the phone adds to the height of each text, however many rows it wraps onto. */
    extra?: number;
}
export const USUAL: Phone = { width: 390, height: 844, fontScale: 1, columns: 40, line: 18, view: 140, page: false };
export const SMALL_LARGE_TEXT: Phone = { width: 320, height: 568, fontScale: 2, columns: 16, line: 36, view: 170, page: true };

/** The smallest phone at the largest text there is, with a low box. */
export const SMALLEST: Phone = { width: 320, height: 568, fontScale: 3.1, columns: 14, line: 40, view: 130, page: true, step: 80 };

/** A narrow window on an iPad at the largest text. */
export const NARROW_IPAD: Phone = { width: 377, height: 1158, fontScale: 3.1, columns: 20, line: 40, view: 415, page: false, step: 4 };

interface Drawn {
    text: string;
    top: number;
    line: number;
    /** The bottom of its last line, wrapped as it is. */
    bottom: number;
}

/** Lays the preview out from what it draws, line by line: every part gets the place a phone would give it. `every`: the parts nothing waits for too. */
export async function layOut({ columns, line, view, extra = 0 }: Phone, every = false) {
    const drawn: Drawn[] = [];
    const leads: { node: Node; y: number; height: number }[] = [];
    const textOf = (node: Node | string): string => (typeof node === 'string' ? node : node.children.map((child) => textOf(child as Node | string)).join(''));
    const place = (node: Node, y: number, top: number): number => {
        const style = (StyleSheet.flatten(node.props.style) ?? {}) as ViewStyle;
        const [padding, block, border] = [style.padding, style.paddingVertical, style.borderWidth].map((size) => (typeof size === 'number' ? size : 0));
        const edge = (block || padding) + border;
        const gap = typeof style.gap === 'number' ? style.gap : 0;
        let height = 0;
        if (node.type === 'Text') {
            const text = textOf(node).replace(/[\u200b\u2066-\u2069]/g, '').replace(/\u00a0/g, ' ');
            height = text.split('\n').reduce((sum, part) => sum + Math.max(1, Math.ceil(part.length / columns)), 0) * line + extra;
            drawn.push({ text, top, line, bottom: top + height });
        } else {
            // What lies over another part takes no room.
            const parts = (node.children.filter((child) => typeof child !== 'string') as Node[]).filter((child) => (StyleSheet.flatten(child.props.style) as ViewStyle | undefined)?.position !== 'absolute');
            if (style.flexDirection === 'row') height = 2 * edge + Math.max(0, ...parts.map((child) => place(child, edge, top + edge)));
            else {
                let at = edge;
                parts.forEach((child, i) => {
                    at += (i ? gap : 0) + place(child, at + (i ? gap : 0), top + at + (i ? gap : 0));
                });
                height = at + edge;
            }
        }
        if (every ? node.props.onLayout && node.props.testID !== 'perm-preview-content' : /^perm-(lead-|placed$|args-box$|other-args$)/.test(String(node.props.testID ?? ''))) leads.push({ node, y, height });
        return height;
    };
    const content = place(screen.getByTestId('perm-preview-content'), 0, 0);
    const lay = (node: Node, y: number, height: number) => fireEvent(node, 'layout', { nativeEvent: { layout: { x: 0, y, width: 300, height } } });
    for (const { node, y, height } of leads) await lay(node, y, height);
    await lay(screen.getByTestId('perm-preview-row', { includeHiddenElements: true }), 0, line + extra);
    await lay(screen.getByTestId('perm-preview-content'), 0, content);
    await lay(screen.getByTestId('perm-preview-scroll'), 0, view);
    await fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 300, content);
    return { drawn, content };
}

const wait = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });

/** Drags down the request a little at a time until Allow opens: how far the box had shown by then, or null when it never does. `every`: as for `layOut`. */
export async function shownWhenAllowed(p: GaiaNotification, phone: Phone, onEverywhere?: (on: boolean) => void, every?: boolean): Promise<{ drawn: Drawn[]; content: number; shown: number | null }> {
    await act(async () => Dimensions.set({ window: { width: phone.width, height: phone.height, fontScale: phone.fontScale, scale: 2 } }));
    const allowableRef: Allowable = { current: null };
    await render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: phone.width, height: phone.height }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>
                <SheetHost>
                    <PermissionPrompt prompt={p} maxHeight={phone.page ? 300 : 560} keepClear={56} onAnswer={jest.fn()} onEverywhere={onEverywhere} allowableRef={allowableRef} />
                </SheetHost>
            </ThemeProvider>
        </SafeAreaProvider>,
    );
    const size = (id: string, height: number) => fireEvent(screen.getByTestId(id), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height } } });
    if (phone.page) {
        await size('perm-head', 48);
        await size('perm-answers', 260);
        await fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 300, 1200);
        await wait(FULL_SCREEN_SETTLE_MS);
        expect(screen.getByTestId('perm-modal')).toBeTruthy();
        await size('perm-modal-scroll', phone.height);
        await size('perm-page-heading', 120);
        await size('perm-modal-pinned', phone.view + 60);
        if (screen.queryByTestId('perm-page-warnings')) await size('perm-page-warnings', 40);
    }
    const { drawn, content } = await layOut(phone, every);
    const box = screen.getByTestId('perm-preview-scroll');
    const to = (event: string, y: number) => fireEvent(box, event, { nativeEvent: { contentOffset: { x: 0, y } } });
    const end = Math.max(0, content - phone.view);
    for (let y = 0; ; y = Math.min(end, y + (phone.step ?? phone.line))) {
        if (y) {
            await to('scrollBeginDrag', y);
            await to('scroll', y);
            await to('scrollEndDrag', y);
            await to('momentumScrollEnd', y);
        }
        // Read first, then Allow's own wait.
        for (let i = 0; i < 3; i++) await wait(APPROVAL_ARM_MS + 50);
        if (allowableRef.current?.()) return { drawn, content, shown: y + phone.view };
        if (y >= end) return { drawn, content, shown: null };
    }
}

export const prompt = (tool: string, toolArgs: Record<string, unknown>, more: Partial<GaiaNotification> = {}): GaiaNotification => ({
    id: 'p1',
    type: 'permission_request',
    agentId: 'gaia',
    agentName: 'GAIA',
    title: '',
    message: '',
    timestamp: 0,
    read: false,
    dismissed: false,
    priority: 'high',
    timeoutSeconds: 600,
    tool,
    toolArgs,
    ...more,
});
export const thirty = (what: (n: number) => string) => Array.from({ length: 30 }, (_, i) => what(i + 1));
export const people = thirty((n) => `person${n}@example.com`);

/** Every part is laid out by hand, on a clock of the test's own. */
export function withApprovalPhone() {
    let saved: ReturnType<typeof Dimensions.get>;
    const hold = globalThis as { holdPreviewLayout?: boolean };
    beforeEach(() => {
        saved = Dimensions.get('window');
        hold.holdPreviewLayout = true;
        jest.useFakeTimers();
    });
    afterEach(async () => {
        jest.useRealTimers();
        hold.holdPreviewLayout = false;
        await act(async () => Dimensions.set({ window: saved }));
    });
}
